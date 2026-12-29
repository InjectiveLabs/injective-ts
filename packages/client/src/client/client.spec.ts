import { inspect } from 'node:util'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { MarketsRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import { encodeTransfer } from './testing.js'
import { fromPrivateKey } from '../signers/local.js'
import { ethToInjective } from '../encoding/index.js'
import { createTestChain } from '../actions/testing.js'
import { defineExtension } from '../extension/index.js'
import { send, fetchAccount } from '../actions/tx/index.js'
import { isSigningClient, createBaseClient } from './index.js'
import { TimeoutError, ValidationError } from '../errors/index.js'
import { testnet, forkNetwork, CLIENT_INTERNAL } from '../types/index.js'
import { defineRoutingExtension } from '../extension/defineRoutingExtension.js'
import type { Client, SigningClient, CreateBaseClientOptions } from './index.js'
import type {
  BaseClient,
  UnroutedContext,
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

const chain = () =>
  defineExtension({
    name: 'chain',
    read: ({ network }) => ({ fetchChainId: () => network.chainId }),
  })

const markets = () =>
  defineExtension({
    name: 'markets',
    read: ({ query }) => ({
      fetchMarkets: () =>
        query(
          InjectiveSpotExchangeRPCClient,
          (service, call) => service.markets(MarketsRequest.create(), call),
          { endpoint: 'indexer' },
        ),
    }),
  })

const bank = () =>
  defineExtension({
    name: 'bank',
    read: () => ({ fetchDenom: (): string => 'inj' }),
    write: (context) => ({ send: () => addressOf(context) }),
  })

const router = (name: string) =>
  defineRoutingExtension({
    name,
    routing: () => ({
      txRouter: async (route) => route,
      canFallBackToWallet: true,
      getSessionSigner: () => Promise.reject(new Error('Not used')),
      getSessionDirectSigner: () => Promise.reject(new Error('Not used')),
    }),
  })

const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const ACCOUNT = { address: RECIPIENT }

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

    expect(Object.keys(client).sort()).toEqual([
      'extend',
      'network',
      'withSigner',
    ])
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

    await expect(fetchAccount(client, ACCOUNT)).rejects.toThrow(TimeoutError)

    const [url, init] = fetch.mock.calls[0]!

    expect(String(url)).toMatch(/^http:\/\/chain\/cosmos\.auth/)
    expect(new Headers(init?.headers).get('x-app')).toBe('spec')
  })

  it('replaces only the given transports', async () => {
    const fetch = createSilentFetch()
    const { reader } = createTestChain()
    const client = createBaseClient({
      fetch,
      retries: 0,
      timeout: 1,
      transports: { grpc: reader[CLIENT_INTERNAL].transports.grpc },
      network: forkNetwork(testnet, {
        endpoints: { indexer: 'http://indexer' },
      }),
    }).extend(markets())

    expect(await fetchAccount(client, ACCOUNT)).toMatchObject({
      accountNumber: 7n,
    })
    expect(fetch).not.toHaveBeenCalled()

    await expect(client.markets.fetchMarkets()).rejects.toThrow(TimeoutError)
    expect(String(fetch.mock.calls[0]![0])).toMatch(/^http:\/\/indexer\//)
  })

  it.each(['log', null, {}])('rejects %o as onTxRecovery', (onTxRecovery) => {
    const error = catchError(() =>
      // @ts-expect-error not a function
      createBaseClient({ onTxRecovery }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: 'onTxRecovery' }] })
  })

  it('has no fees delegated when the network has no gateway', async () => {
    const { reader, accepted } = createTestChain()
    const { address } = await signer.getAccount()
    const client = createBaseClient({
      feeMode: { type: 'feeDelegation' },
      transports: { grpc: reader[CLIENT_INTERNAL].transports.grpc },
      network: forkNetwork(testnet, { endpoints: { web3Gateway: null } }),
    }).withSigner(signer)

    await expect(
      send(client, encodeTransfer({ from: address, to: RECIPIENT })),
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

  it.each(['chain', 'extend', 'network', 'withSigner'])(
    'rejects an extension named %s',
    (name) => {
      const client = createBaseClient().extend(chain())
      const error = catchError(() => client.extend(defineExtension({ name })))

      expect(error).toBeInstanceOf(ValidationError)
      expect(error).toMatchObject({
        issues: [{ path: name }],
        message: `The client already has a property named "${name}"`,
      })
    },
  )

  it('rejects what defineExtension did not make', () => {
    expect(() =>
      // @ts-expect-error not an extension
      createBaseClient().extend(() => ({ chain: {} })),
    ).toThrow(ValidationError)
  })

  it('takes one router only, with or without a signer', () => {
    const client = createBaseClient().extend(router('first'))

    for (const either of [client, client.withSigner(signer)]) {
      expect(() => either.extend(router('second'))).toThrow(
        '"first" already routes the transactions of the client',
      )
    }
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

  it('requires a signer', () => {
    // @ts-expect-error a signer is required
    expect(() => createBaseClient().withSigner(undefined)).toThrow(
      ValidationError,
    )
  })
})

describe('routing', () => {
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

    expectTypeOf(readOnly.bank).toEqualTypeOf<{
      fetchDenom: () => string
    }>()
    expectTypeOf(signing.bank.send).toEqualTypeOf<() => Promise<string>>()
    expectTypeOf(signing.bank.fetchDenom).toEqualTypeOf<() => string>()
    expectTypeOf(signing.chain.fetchChainId).toEqualTypeOf<() => string>()
    expectTypeOf(signing.withSigner(otherSigner).bank.send).toEqualTypeOf<
      () => Promise<string>
    >()
    expectTypeOf(
      createBaseClient({ signer }).extend(bank()).bank.send,
    ).toEqualTypeOf<() => Promise<string>>()
  })

  it('takes a signing client where a read-only one is expected', () => {
    const readOnly = createBaseClient().extend(bank())
    const signing = readOnly.withSigner(signer)

    expectTypeOf(signing).toExtend<typeof readOnly>()
    expectTypeOf(readOnly).not.toExtend<typeof signing>()
    expectTypeOf<SigningClient>().toExtend<Client>()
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
