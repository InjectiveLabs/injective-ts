import { inspect } from 'node:util'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { fromPrivateKey } from '../signers/local.js'
import { ethToInjective } from '../encoding/index.js'
import { createTestChain } from '../actions/testing.js'
import { fetchMarkets } from '../actions/spot/index.js'
import { send, fetchBalance } from '../actions/bank/index.js'
import { isSigningClient, createBaseClient } from './index.js'
import { TimeoutError, ValidationError } from '../errors/index.js'
import {
  testnet,
  forkNetwork,
  CLIENT_PATCH,
  CLIENT_INTERNAL,
} from '../types/index.js'
import type { CreateBaseClientOptions } from './index.js'
import type {
  TxRoute,
  BaseClient,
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

const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const BALANCE = { address: RECIPIENT, denom: 'inj' }

const createSilentFetch = () =>
  vi.fn<typeof globalThis.fetch>(() => new Promise(() => undefined))

const catchError = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }

  return expect.unreachable('Expected an error')
}

describe('createBaseClient', () => {
  it('exposes nothing but its methods', () => {
    const client = createBaseClient({
      signer,
      headers: { authorization: 'secret' },
    })

    expect(Object.keys(client).sort()).toEqual(['extend', 'withSigner'])
    expect(Object.hasOwn({ ...client }, CLIENT_INTERNAL)).toBe(false)
    expect(inspect(client, { depth: null })).not.toMatch(/internal|signDirect/)
  })

  it('sends requests with the given fetch, headers and timeout', async () => {
    const fetch = createSilentFetch()
    const client = createBaseClient({
      fetch,
      retries: 0,
      timeout: 1,
      headers: { 'x-app': 'spec' },
      network: forkNetwork(testnet, { endpoints: { grpc: 'http://chain' } }),
    })

    await expect(fetchBalance(client, BALANCE)).rejects.toThrow(TimeoutError)

    const [url, init] = fetch.mock.calls[0]!

    expect(String(url)).toMatch(/^http:\/\/chain\/cosmos\.bank/)
    expect(new Headers(init?.headers).get('x-app')).toBe('spec')
  })

  it('replaces only the given transports', async () => {
    const fetch = createSilentFetch()
    const { reader } = createTestChain({
      Balance: () => ({ balance: { denom: 'inj', amount: '25' } }),
    })
    const client = createBaseClient({
      fetch,
      retries: 0,
      timeout: 1,
      transports: { grpc: reader[CLIENT_INTERNAL].transports.grpc },
      network: forkNetwork(testnet, {
        endpoints: { indexer: 'http://indexer' },
      }),
    })

    expect(await fetchBalance(client, BALANCE)).toMatchObject({ amount: 25n })
    expect(fetch).not.toHaveBeenCalled()

    await expect(fetchMarkets(client)).rejects.toThrow(TimeoutError)
    expect(String(fetch.mock.calls[0]![0])).toMatch(/^http:\/\/indexer\//)
  })

  it('has no fees delegated when the network has no gateway', async () => {
    const { reader, accepted } = createTestChain()
    const client = createBaseClient({
      feeMode: { type: 'feeDelegation' },
      transports: { grpc: reader[CLIENT_INTERNAL].transports.grpc },
      network: forkNetwork(testnet, { endpoints: { web3Gateway: null } }),
    }).withSigner(signer)

    await expect(
      send(client, { to: RECIPIENT, amount: 1n, denom: 'inj' }),
    ).rejects.toThrow(ValidationError)
    expect(accepted).toEqual([])
  })
})

describe('extend', () => {
  it('returns a new client, leaving the original as it was', () => {
    const base = createBaseClient()
    const extended = base.extend(chain())

    expect(extended).not.toBe(base)
    expect(extended.chain.fetchChainId()).toBe('injective-1')
    expect(base).not.toHaveProperty('chain')
    expect(base.withSigner(signer)).not.toHaveProperty('chain')
  })

  it.each([
    ['chain', { chain: {} }],
    ['extend', { extend: () => undefined }],
    ['withSigner', { withSigner: () => undefined }],
    ['Symbol(injective.client.internal)', { [CLIENT_INTERNAL]: {} }],
  ])('rejects a scope named %s', (path, scope) => {
    const client = createBaseClient().extend(chain())
    const error = catchError(() =>
      client.extend((_context: ClientContext) => ({ extra: {}, ...scope })),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      issues: [{ path }],
      message: `The client already has a property named "${path}"`,
    })
  })
})

describe('withSigner', () => {
  it('attaches every scope again, with its write methods', async () => {
    const readOnly = createBaseClient().extend(chain()).extend(bank())
    const signing = readOnly.withSigner(signer)

    expect(signing.chain.fetchChainId()).toBe('injective-1')
    expect(await signing.bank.send()).toBe(
      await addressOf(createBaseClient({ signer })),
    )
    expect(Object.keys(readOnly.bank)).toEqual(['fetchDenom'])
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

describe('patches', () => {
  it('stay out of the client', () => {
    const client = createBaseClient({ signer }).extend(
      (_context: ClientContext) => ({
        router: {},
        [CLIENT_PATCH]: { txRouter: async (route: TxRoute) => route },
      }),
    )

    expect(Reflect.ownKeys(client)).not.toContain(CLIENT_PATCH)
  })

  it('cannot route a transaction twice', () => {
    expectTypeOf<SigningClientContext>().not.toExtend<UnroutedContext>()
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

    expect(isSigningClient(extended)).toBe(false)
    expect(isSigningClient(client)).toBe(true)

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
