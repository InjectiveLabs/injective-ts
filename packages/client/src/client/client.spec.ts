import { inspect } from 'node:util'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { fromPrivateKey } from '../signers/local.js'
import { ValidationError } from '../errors/index.js'
import { createSequenceManager } from '../tx/sequence.js'
import { isSigningClient, createBaseClient } from './index.js'
import {
  mainnet,
  testnet,
  forkNetwork,
  CLIENT_PATCH,
  CLIENT_INTERNAL,
} from '../types/index.js'
import type { TxContext } from '../tx/index.js'
import type { CreateBaseClientOptions } from './index.js'
import type {
  TxRoute,
  TxRouter,
  BaseClient,
  ClientPatch,
  NetworkConfig,
  ClientContext,
  UnroutedContext,
  ClientDecorator,
  TransportContext,
  SigningBaseClient,
  SigningClientContext,
} from '../types/index.js'

const signer = fromPrivateKey(new Uint8Array(32).fill(1))
const otherSigner = fromPrivateKey(new Uint8Array(32).fill(2))

const addressOf = async (context: SigningClientContext): Promise<string> => {
  const account = context[CLIENT_INTERNAL].signer

  return account.type === 'eip712'
    ? account.getAddress()
    : (await account.getAccount()).address
}

type ChainScope = {
  readonly chain: { fetchChainId(): string }
}

type BankReadMethods = { fetchDenom(): string }

type BankWriteMethods = BankReadMethods & { send(): Promise<string> }

type BankReadScope = { readonly bank: BankReadMethods }

type BankWriteScope = { readonly bank: BankWriteMethods }

const chain =
  () =>
  (context: TransportContext): ChainScope => ({
    chain: { fetchChainId: () => context[CLIENT_INTERNAL].network.chainId },
  })

const hasSigner = (context: ClientContext): context is SigningClientContext =>
  context[CLIENT_INTERNAL].signer !== undefined

const bank = (): ClientDecorator<BankReadScope, BankWriteScope> => {
  function decorate(context: SigningClientContext): BankWriteScope
  function decorate(context: ClientContext): BankReadScope
  function decorate(context: ClientContext): BankReadScope {
    const read: BankReadMethods = { fetchDenom: () => 'inj' }
    const write = hasSigner(context) && { send: () => addressOf(context) }

    return { bank: { ...read, ...write } }
  }

  return decorate
}

const observeEndpoints = () => {
  const used: string[] = []
  const network: NetworkConfig = {
    ...testnet,
    endpoints: {
      get grpc() {
        used.push('grpc')

        return testnet.endpoints.grpc
      },
      get indexer() {
        used.push('indexer')

        return testnet.endpoints.indexer
      },
      get web3Gateway() {
        used.push('web3Gateway')

        return testnet.endpoints.indexer
      },
    },
  }

  return { used, network }
}

const catchError = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }

  return expect.unreachable('Expected an error')
}

describe('createBaseClient', () => {
  it('defaults to a read-only mainnet client with direct fees', () => {
    const internals = createBaseClient()[CLIENT_INTERNAL]

    expect(internals.network).toBe(mainnet)
    expect(internals.feeMode).toEqual({ type: 'direct' })
    expect(internals.signer).toBeUndefined()
    expect(internals.decorators).toEqual([])
  })

  it('exposes nothing but its methods', () => {
    const client = createBaseClient({
      signer,
      headers: { authorization: 'secret' },
    })

    expect(Object.keys(client).sort()).toEqual(['extend', 'withSigner'])
    expect(Object.hasOwn({ ...client }, CLIENT_INTERNAL)).toBe(false)
    expect(inspect(client, { depth: null })).not.toMatch(/internal|signDirect/)
  })

  it('creates each transport once, when it is first used', () => {
    const { used, network } = observeEndpoints()
    const client = createBaseClient({ network }).extend(bank())
    const { transports } = client.withSigner(signer)[CLIENT_INTERNAL]

    expect(used).toEqual([])

    const { grpc } = transports

    expect(used).toEqual(['grpc'])
    expect(transports.grpc).toBe(grpc)
    expect(client[CLIENT_INTERNAL].transports.grpc).toBe(grpc)
    expect(used).toEqual(['grpc'])

    expect(transports.indexer).toBe(transports.indexer)
    expect(used).toEqual(['grpc', 'indexer'])
  })

  it('uses the given transports', () => {
    const { grpc } = createBaseClient()[CLIENT_INTERNAL].transports
    const { used, network } = observeEndpoints()
    const client = createBaseClient({ network, transports: { grpc } })
    const { transports } = client[CLIENT_INTERNAL]

    expect(transports.grpc).toBe(grpc)
    expect(transports.indexer).not.toBe(grpc)
    expect(used).toEqual(['indexer'])
  })

  it('has no gateway when the network has none', () => {
    const { name, chainId, evmChainId, ethereumChainId } = mainnet
    const network = {
      name,
      chainId,
      evmChainId,
      ethereumChainId,
      endpoints: { grpc: 'http://chain', indexer: 'http://indexer' },
    }

    expect(
      createBaseClient({ network })[CLIENT_INTERNAL].transports.web3Gateway,
    ).toBeUndefined()
  })

  it('sends requests with the given fetch, headers and timeout', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      () => new Promise(() => undefined),
    )
    const client = createBaseClient({
      fetch,
      timeout: 1,
      headers: { 'x-app': 'spec' },
      network: forkNetwork(testnet, { endpoints: { grpc: 'http://chain' } }),
    })
    const query = new QueryClient(client[CLIENT_INTERNAL].transports.grpc)

    await expect(
      query.balance({ address: 'inj1a', denom: 'inj' }).response,
    ).rejects.toMatchObject({ code: 'DEADLINE_EXCEEDED' })

    const [url, init] = fetch.mock.calls[0]!

    expect(String(url)).toMatch(/^http:\/\/chain\/cosmos\.bank/)
    expect(new Headers(init?.headers).get('x-app')).toBe('spec')
  })

  it('hands the sequence manager to the transaction pipeline', () => {
    const sequenceManager = createSequenceManager(async () => ({
      sequence: 0n,
      accountNumber: 0n,
    }))
    const context: TxContext = createBaseClient({ sequenceManager })
      .extend(bank())
      .withSigner(signer)

    expect(context[CLIENT_INTERNAL].sequenceManager).toBe(sequenceManager)
  })
})

describe('isSigningClient', () => {
  it('tells signing clients from read-only ones', () => {
    const readOnly = createBaseClient()

    expect(isSigningClient(readOnly)).toBe(false)
    expect(isSigningClient(createBaseClient({ signer }))).toBe(true)
    expect(isSigningClient(readOnly.withSigner(signer))).toBe(true)
    expect(isSigningClient(readOnly)).toBe(false)
  })
})

describe('extend', () => {
  it('returns a new client, leaving the original as it was', () => {
    const base = createBaseClient()
    const extended = base.extend(chain())

    expect(extended).not.toBe(base)
    expect(extended.chain.fetchChainId()).toBe('injective-1')
    expect(base).not.toHaveProperty('chain')
    expect(base[CLIENT_INTERNAL].decorators).toEqual([])
  })

  it('keeps the scopes that were attached before', () => {
    const withChain = createBaseClient().extend(chain())
    const client = withChain.extend(bank())

    expect(client.chain).toBe(withChain.chain)
    expect(client.bank.fetchDenom()).toBe('inj')
    expect(withChain).not.toHaveProperty('bank')
  })

  it.each([
    ['chain', { chain: {} }],
    ['extend', { extend: () => undefined }],
    ['withSigner', { withSigner: () => undefined }],
    ['Symbol(injective.client.internal)', { [CLIENT_INTERNAL]: {} }],
  ])('rejects a scope named %s', (path, scope) => {
    const client = createBaseClient().extend(chain())
    const { chain: scopeBefore, extend, withSigner } = client
    const internals = client[CLIENT_INTERNAL]
    const error = catchError(() =>
      client.extend((_context: ClientContext) => ({ extra: {}, ...scope })),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      issues: [{ path }],
      message: `The client already has a property named "${path}"`,
    })
    expect(client).toEqual({ extend, withSigner, chain: scopeBefore })
    expect(client[CLIENT_INTERNAL]).toBe(internals)
    expect(internals.decorators).toHaveLength(1)
  })
})

describe('withSigner', () => {
  it('replays the decorators in order, with their write methods', async () => {
    const order: string[] = []
    const readOnly = createBaseClient()
      .extend((context: ClientContext) => {
        order.push('chain')

        return chain()(context)
      })
      .extend((context: ClientContext) => {
        order.push('last')

        return { last: { isSigning: !!context[CLIENT_INTERNAL].signer } }
      })
      .extend(bank())

    order.length = 0

    const signing = readOnly.withSigner(signer)

    expect(order).toEqual(['chain', 'last'])
    expect(signing.chain.fetchChainId()).toBe('injective-1')
    expect(signing.last.isSigning).toBe(true)
    expect(await signing.bank.send()).toBe(
      await addressOf(createBaseClient({ signer })),
    )

    expect(readOnly.last.isSigning).toBe(false)
    expect(Object.keys(readOnly.bank)).toEqual(['fetchDenom'])
    expect(isSigningClient(readOnly)).toBe(false)
  })

  it('replaces the signer of a signing client', async () => {
    const first = createBaseClient().extend(bank()).withSigner(signer)
    const second = first.withSigner(otherSigner)
    const [address, otherAddress] = await Promise.all([
      addressOf(createBaseClient({ signer })),
      addressOf(createBaseClient({ signer: otherSigner })),
    ])

    expect(otherAddress).not.toBe(address)
    expect(await second.bank.send()).toBe(otherAddress)
    expect(await first.bank.send()).toBe(address)
  })

  it('keeps everything but the signer', () => {
    const readOnly = createBaseClient({
      network: testnet,
      feeMode: { type: 'feeDelegation' },
    }).extend(bank())
    const signing = readOnly.withSigner(signer)

    expect(signing[CLIENT_INTERNAL]).toEqual({
      ...readOnly[CLIENT_INTERNAL],
      signer,
    })
    expect(signing[CLIENT_INTERNAL].transports.grpc).toBe(
      readOnly[CLIENT_INTERNAL].transports.grpc,
    )
  })

  it('rejects scopes that only collide once there is a signer', () => {
    const client = createBaseClient()
      .extend(chain())
      .extend((context: ClientContext) =>
        context[CLIENT_INTERNAL].signer ? { chain: {} } : {},
      )

    expect(() => client.withSigner(signer)).toThrow(ValidationError)
  })

  it('requires a signer', () => {
    // @ts-expect-error a signer is required
    expect(() => createBaseClient().withSigner(undefined)).toThrow(
      ValidationError,
    )
  })
})

type RouterMethods = { readonly isRouter: true }

type RouterScope = { readonly router: RouterMethods }

type ProbeScope = { readonly probe: { getRouter(): TxRouter | undefined } }

const probe =
  () =>
  (context: ClientContext): ProbeScope => ({
    probe: { getRouter: () => context[CLIENT_INTERNAL].txRouter },
  })

const createRouterScope = () => {
  const contexts: ClientContext[] = []
  const routers: TxRouter[] = []
  const router =
    (): ClientDecorator<RouterScope> =>
    (context: ClientContext): RouterScope & ClientPatch => {
      const scope: RouterScope = { router: { isRouter: true } }

      contexts.push(context)

      if (!hasSigner(context)) {
        return scope
      }

      const txRouter = async (route: TxRoute): Promise<TxRoute> => route

      routers.push(txRouter)

      return { ...scope, [CLIENT_PATCH]: { txRouter } }
    }

  return { router, routers, contexts }
}

describe('patches', () => {
  it.each(['before', 'after'])(
    'reaches a scope that is attached %s the router',
    (position) => {
      const { router, routers } = createRouterScope()
      const base = createBaseClient({ signer })
      const client =
        position === 'before'
          ? base.extend(probe()).extend(router())
          : base.extend(router()).extend(probe())

      expect(routers).toHaveLength(1)
      expect(client.probe.getRouter()).toBe(routers[0])
      expect(client[CLIENT_INTERNAL].txRouter).toBe(routers[0])
      expect(client[CLIENT_INTERNAL].decorators).toHaveLength(2)
    },
  )

  it('cannot be routed twice', () => {
    expectTypeOf<SigningClientContext>().not.toExtend<UnroutedContext>()
  })

  it('gives the router the client without itself', () => {
    const { router, contexts } = createRouterScope()

    createBaseClient({ signer }).extend(probe()).extend(router())

    expect(contexts[0]?.[CLIENT_INTERNAL].txRouter).toBeUndefined()
  })

  it.each(['before', 'after'])(
    'routes again for another signer, with a scope %s the router',
    (position) => {
      const { router, routers, contexts } = createRouterScope()
      const base = createBaseClient()
      const readOnly =
        position === 'before'
          ? base.extend(probe()).extend(router())
          : base.extend(router()).extend(probe())
      const first = readOnly.withSigner(signer)
      const second = first.withSigner(otherSigner)

      expect(readOnly.probe.getRouter()).toBeUndefined()
      expect(routers).toHaveLength(2)
      expect(first.probe.getRouter()).toBe(routers[0])
      expect(second.probe.getRouter()).toBe(routers[1])
      expect(second[CLIENT_INTERNAL].txRouter).toBe(routers[1])
      expect(second[CLIENT_INTERNAL].decorators).toHaveLength(2)
      expect(contexts.at(-1)?.[CLIENT_INTERNAL]).toMatchObject({
        signer: otherSigner,
        txRouter: undefined,
      })
    },
  )

  it('leaves the original and its other extensions alone', () => {
    const { router, routers } = createRouterScope()
    const base = createBaseClient({ signer }).extend(probe())
    const routed = base.extend(router())
    const sibling = base.extend(chain())

    expect(routed.probe.getRouter()).toBe(routers[0])
    expect(base.probe.getRouter()).toBeUndefined()
    expect(sibling.probe.getRouter()).toBeUndefined()
    expect(sibling[CLIENT_INTERNAL].txRouter).toBeUndefined()
  })

  it('stays out of the client', () => {
    const { router } = createRouterScope()
    const client = createBaseClient({ signer })
      .extend(probe())
      .extend(router())
      .extend(chain())

    expectTypeOf(client.router).toEqualTypeOf<RouterMethods>()
    expect(Object.keys(client).sort()).toEqual([
      'chain',
      'extend',
      'probe',
      'router',
      'withSigner',
    ])
    expect(Reflect.ownKeys(client)).not.toContain(CLIENT_PATCH)
    expect(Object.getOwnPropertySymbols({ ...client })).toEqual([])
  })

  it('still rejects scopes that collide', () => {
    const { router } = createRouterScope()
    const client = createBaseClient({ signer }).extend(router())

    expect(() => client.extend(router())).toThrow(ValidationError)
  })
})

describe('types', () => {
  it('returns a signing client only when there is a signer', () => {
    const options: CreateBaseClientOptions = {}

    expectTypeOf(createBaseClient()).toEqualTypeOf<BaseClient>()
    expectTypeOf(
      createBaseClient({ network: testnet }),
    ).toEqualTypeOf<BaseClient>()
    expectTypeOf(
      createBaseClient({ signer }),
    ).toEqualTypeOf<SigningBaseClient>()
    expectTypeOf(createBaseClient(options)).toEqualTypeOf<
      BaseClient | SigningBaseClient
    >()
  })

  it('has no write methods until there is a signer', () => {
    const readOnly = createBaseClient().extend(chain()).extend(bank())
    const signing = readOnly.withSigner(signer)

    // @ts-expect-error writes need a signer
    expect(() => readOnly.bank.send()).toThrow(TypeError)

    expectTypeOf(readOnly.bank).toEqualTypeOf<BankReadMethods>()
    expectTypeOf(signing.bank.send).toEqualTypeOf<() => Promise<string>>()
    expectTypeOf(signing.bank.fetchDenom).toEqualTypeOf<() => string>()
    expectTypeOf(signing.chain).toEqualTypeOf<ChainScope['chain']>()
    expectTypeOf(signing.withSigner(otherSigner).bank.send).toEqualTypeOf<
      () => Promise<string>
    >()
    expectTypeOf(
      createBaseClient({ signer }).extend(bank()).bank.send,
    ).toEqualTypeOf<() => Promise<string>>()
  })

  it('narrows with isSigningClient', async () => {
    const options: CreateBaseClientOptions = { signer }
    const client = createBaseClient(options)
    const extended = createBaseClient().extend(bank())
    const either: typeof extended | ReturnType<typeof extended.withSigner> =
      extended.withSigner(signer)

    if (isSigningClient(client)) {
      expectTypeOf(client).toEqualTypeOf<SigningBaseClient>()
    } else {
      expectTypeOf(client).toEqualTypeOf<BaseClient>()
    }

    // @ts-expect-error not narrowed yet
    expect(either.bank.send).toBeTypeOf('function')

    expect(isSigningClient(either) && (await either.bank.send())).toMatch(
      /^inj1/,
    )
  })
})
