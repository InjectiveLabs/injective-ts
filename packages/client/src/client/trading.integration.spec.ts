import { bech32 } from '@scure/base'
import { autosign } from '@injectivelabs/client/autosign'
import { it, expect, describe, expectTypeOf } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { GrpcWebFetchTransport } from '@protobuf-ts/grpcweb-transport'
import { fromWalletStrategy } from '@injectivelabs/client/legacy-wallet'
import { testnet, createClient, isSigningClient } from '@injectivelabs/client'
import { ethToInjective, getSubaccountId } from '@injectivelabs/client/encoding'
import { InjectivePortfolioRPC } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb'
import { InjectiveSpotExchangeRPC } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPC } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import {
  MsgDeposit,
  MsgCreateSpotLimitOrder,
  MsgCreateDerivativeLimitOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { createGrpcWebFetch } from './testing.js'
import {
  HEIGHT,
  PRIMARY,
  MSG_SEND,
  MSG_GRANT,
  createNode,
  decodeExec,
  toTypeUrls,
  PRIVATE_KEY,
  MSG_DELEGATE,
  createWallet,
  EXECUTE_COMPAT,
  GRANT_ALLOWANCE,
  isSignedByWallet,
  isSignedDirectly,
} from './fakeNode.js'
import type { Client, Subscription, SigningClient } from '@injectivelabs/client'
import type { StreamHandler } from './testing.js'

const INDEXER = 'https://indexer.test'
const SPOT_MARKET = `0x${'a1'.repeat(32)}`
const DERIVATIVE_MARKET = `0x${'b2'.repeat(32)}`
const SUBACCOUNT = getSubaccountId(PRIMARY, 1)
const DEFAULT_SUBACCOUNT = getSubaccountId(PRIMARY)
const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const VALIDATOR = bech32.encode(
  'injvaloper',
  bech32.toWords(new Uint8Array(20).fill(2)),
)

const MSG_DEPOSIT = '/injective.exchange.v2.MsgDeposit'
const MSG_SPOT_ORDER = '/injective.exchange.v2.MsgCreateSpotLimitOrder'
const MSG_DERIVATIVE_ORDER =
  '/injective.exchange.v2.MsgCreateDerivativeLimitOrder'

const TRANSFER = { to: RECIPIENT, amount: '1.5', denom: 'inj' }
const DELEGATION = { validator: VALIDATOR, amount: '2' }
const EXECUTION = { contract: CONTRACT, msg: { swap: {} } }
const ALLOWANCE = {
  grantee: RECIPIENT,
  allowance: { type: 'basic' },
} as const
const GRANT = {
  grantee: RECIPIENT,
  authorization: { type: 'generic', msgTypeUrl: MSG_SEND },
} as const
const DEPOSIT = { subaccountId: SUBACCOUNT, amount: '2', denom: 'inj' }
const SPOT_ORDER = {
  marketId: SPOT_MARKET,
  orderType: 'buy',
  price: '25.5009',
  quantity: '10',
} as const
const DERIVATIVE_ORDER = {
  marketId: DERIVATIVE_MARKET,
  orderType: 'buy',
  price: '25.55',
  quantity: '10',
  leverage: '5',
} as const

const WIRE_MARKETS = {
  [SPOT_MARKET]: {
    ticker: 'INJ/USDT',
    marketStatus: 'active',
    baseDenom: 'inj',
    quoteDenom: 'usdt',
    baseTokenMeta: { decimals: 18 },
    quoteTokenMeta: { decimals: 6 },
    makerFeeRate: '-0.0001',
    takerFeeRate: '0.001',
    minPriceTickSize: '0.000000000000001',
    minQuantityTickSize: '10000000000000000',
    minNotional: '1000000',
  },
  [DERIVATIVE_MARKET]: {
    ticker: 'INJ/USDT PERP',
    marketStatus: 'active',
    oracleBase: 'INJ',
    oracleQuote: 'USDT',
    oracleType: 'pyth',
    initialMarginRatio: '0.05',
    maintenanceMarginRatio: '0.02',
    quoteDenom: 'usdt',
    quoteTokenMeta: { decimals: 6 },
    makerFeeRate: '-0.0001',
    takerFeeRate: '0.0005',
    isPerpetual: true,
    minPriceTickSize: '100000',
    minQuantityTickSize: '0.1',
    minNotional: '1000000',
  },
}

const toTransport = (baseUrl: string, fetch: typeof globalThis.fetch) =>
  new GrpcWebFetchTransport({ baseUrl, fetch })

const createBackend = (streams?: Record<string, StreamHandler>) => {
  const node = createNode()
  const indexer = createGrpcWebFetch({
    streams,
    endpoint: INDEXER,
    services: [
      InjectivePortfolioRPC,
      InjectiveSpotExchangeRPC,
      InjectiveDerivativeExchangeRPC,
    ],
    handlers: {
      Market: ({ marketId }: { marketId: keyof typeof WIRE_MARKETS }) => ({
        market: { ...WIRE_MARKETS[marketId], marketId },
      }),
      OrderbookV2: () => ({
        orderbook: {
          sequence: 7n,
          buys: [{ price: '0.0000000000255', quantity: '3000000000000000000' }],
          sells: [{ price: '0.000000000026', quantity: '1000000000000000000' }],
        },
      }),
    },
  })

  return {
    ...node,
    options: {
      network: testnet,
      transports: {
        indexer: toTransport(INDEXER, indexer),
        grpc: toTransport(node.endpoint, node.fetch),
      },
    },
  }
}

const createStrategy = ({ wallet }: ReturnType<typeof createWallet>) => {
  const unsupported = async (): Promise<never> => {
    throw new Error('Not supported by the wallet')
  }

  return {
    getWallet: () => 'metamask',
    getPubKey: unsupported,
    signArbitrary: unsupported,
    signCosmosTransaction: unsupported,
    signAminoCosmosTransaction: unsupported,
    getEthereumChainId: async () => `0x${testnet.ethereumChainId.toString(16)}`,
    getAddresses: async () => [await wallet.getAddress()],
    signEip712TypedData: async (typedData: string, address: string) => {
      expect(address).toBe(await wallet.getAddress())

      return wallet.signTypedData(JSON.parse(typedData))
    },
  }
}

const readFirst = async <T>(subscription: Subscription<T>): Promise<T> => {
  for await (const item of subscription) {
    return item
  }

  throw new Error('The subscription ended without an item')
}

describe('createClient', () => {
  it('has every scope, and no writes without a signer', async () => {
    const client = createClient(createBackend().options)

    expectTypeOf(client).toEqualTypeOf<Client>()
    expect(isSigningClient(client)).toBe(false)
    expect(Object.keys(client).toSorted()).toEqual([
      'authz',
      'bank',
      'derivatives',
      'extend',
      'feegrant',
      'portfolio',
      'spot',
      'staking',
      'tx',
      'wasm',
      'withSigner',
    ])

    const transfer = await client.bank.prepareSend({
      ...TRANSFER,
      from: PRIMARY,
    })

    // @ts-expect-error the client has no signer
    expect(() => client.tx.send([transfer])).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.bank.send(TRANSFER)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.wasm.execute(EXECUTION)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.authz.grant(GRANT)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.staking.delegate(DELEGATION)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.feegrant.grant(ALLOWANCE)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.portfolio.deposit(DEPOSIT)).toThrow(TypeError)
    // @ts-expect-error the client has no signer
    expect(() => client.spot.placeLimitOrder(SPOT_ORDER)).toThrow(TypeError)
    expect(() =>
      // @ts-expect-error the client has no signer
      client.derivatives.placeLimitOrder(DERIVATIVE_ORDER),
    ).toThrow(TypeError)

    expect(
      await client.spot.fetchMarket({ marketId: SPOT_MARKET }),
    ).toMatchObject({ ticker: 'INJ/USDT', minPriceTickSize: '0.001' })
  })

  it('writes with every scope once it has the wallet of a legacy strategy', async () => {
    const { last, accepted, options } = createBackend()
    const primary = createWallet()
    const client = createClient(options).withSigner(
      fromWalletStrategy(createStrategy(primary), { address: PRIMARY }),
    )

    expectTypeOf(client).toEqualTypeOf<SigningClient>()
    expect(isSigningClient(client)).toBe(true)

    const transfer = await client.bank.prepareSend(TRANSFER)
    const writes = [
      [MSG_SEND, () => client.tx.send([transfer])],
      [MSG_SEND, () => client.bank.send(TRANSFER)],
      [MSG_DELEGATE, () => client.staking.delegate(DELEGATION)],
      [MSG_GRANT, () => client.authz.grant(GRANT)],
      [GRANT_ALLOWANCE, () => client.feegrant.grant(ALLOWANCE)],
      [EXECUTE_COMPAT, () => client.wasm.execute(EXECUTION)],
      [MSG_SPOT_ORDER, () => client.spot.placeLimitOrder(SPOT_ORDER)],
      [
        MSG_DERIVATIVE_ORDER,
        () => client.derivatives.placeLimitOrder(DERIVATIVE_ORDER),
      ],
      [MSG_DEPOSIT, () => client.portfolio.deposit(DEPOSIT)],
    ] as const

    for (const [typeUrl, write] of writes) {
      const { txHash, height } = await write()

      expect({ txHash, height }).toEqual({
        height: HEIGHT,
        txHash: last().hash,
      })
      expect(toTypeUrls(last().msgs)).toEqual([typeUrl])
      expect(isSignedByWallet(last(), primary)).toBe(true)
    }

    expect(accepted).toHaveLength(writes.length)
  })

  it('can write right away with a signer', async () => {
    const { last, options } = createBackend()
    const client = createClient({
      ...options,
      signer: fromPrivateKey(PRIVATE_KEY),
    })

    expectTypeOf(client).toEqualTypeOf<SigningClient>()

    await client.portfolio.deposit(DEPOSIT)

    expect(isSignedDirectly(last())).toBe(true)
    expect(MsgDeposit.fromBinary(last().msgs[0]!.value)).toEqual({
      sender: PRIMARY,
      subaccountId: SUBACCOUNT,
      amount: { denom: 'inj', amount: '2000000000000000000' },
    })
  })
})

describe('trading with autosign', () => {
  it('places orders with the session, and deposits with the wallet', async () => {
    const { last, grants, options } = createBackend()
    const primary = createWallet()
    const client = createClient({ ...options, signer: primary.wallet }).extend(
      autosign({
        grants: [
          { authorization: { type: 'generic', msgTypeUrl: MSG_SPOT_ORDER } },
          {
            authorization: {
              type: 'generic',
              msgTypeUrl: MSG_DERIVATIVE_ORDER,
            },
          },
        ],
      }),
    )
    const { sessionAddress } = await client.autosign.setup()

    expect(isSignedByWallet(last(), primary)).toBe(true)
    expect([...grants.keys()]).toEqual([
      `${PRIMARY} ${sessionAddress} ${MSG_SPOT_ORDER}`,
      `${PRIMARY} ${sessionAddress} ${MSG_DERIVATIVE_ORDER}`,
    ])

    const signatures = primary.signTypedData.mock.calls.length

    await client.spot.placeLimitOrder(SPOT_ORDER)

    const spotExec = decodeExec(last())

    expect(last().signedBy).toBe(sessionAddress)
    expect(isSignedDirectly(last())).toBe(true)
    expect(spotExec.grantee).toBe(sessionAddress)
    expect(toTypeUrls(spotExec.msgs)).toEqual([MSG_SPOT_ORDER])
    expect(
      MsgCreateSpotLimitOrder.fromBinary(spotExec.msgs[0]!.value),
    ).toMatchObject({
      sender: PRIMARY,
      order: {
        marketId: SPOT_MARKET,
        orderInfo: {
          price: '25500000000000000000',
          quantity: '10000000000000000000',
          subaccountId: DEFAULT_SUBACCOUNT,
        },
      },
    })

    await client.derivatives.placeLimitOrder(DERIVATIVE_ORDER)

    const derivativeExec = decodeExec(last())

    expect(last().signedBy).toBe(sessionAddress)
    expect(isSignedDirectly(last())).toBe(true)
    expect(derivativeExec.grantee).toBe(sessionAddress)
    expect(toTypeUrls(derivativeExec.msgs)).toEqual([MSG_DERIVATIVE_ORDER])
    expect(
      MsgCreateDerivativeLimitOrder.fromBinary(derivativeExec.msgs[0]!.value),
    ).toMatchObject({
      sender: PRIMARY,
      order: {
        marketId: DERIVATIVE_MARKET,
        margin: '51000000000000000000',
        orderInfo: {
          price: '25500000000000000000',
          quantity: '10000000000000000000',
          subaccountId: DEFAULT_SUBACCOUNT,
        },
      },
    })
    expect(primary.signTypedData).toHaveBeenCalledTimes(signatures)

    await client.portfolio.deposit(DEPOSIT)

    expect(toTypeUrls(last().msgs)).toEqual([MSG_DEPOSIT])
    expect(isSignedByWallet(last(), primary)).toBe(true)
    expect(primary.signTypedData).toHaveBeenCalledTimes(signatures + 1)
  })
})

describe('streaming', () => {
  it('keeps the orderbook of a spot market up to date', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const { options } = createBackend({
      StreamOrderbookUpdate: ({ marketIds }, send, signal) => {
        signals.push(signal)
        send({
          marketId: marketIds[0],
          orderbookLevelUpdates: {
            sequence: 8n,
            marketId: marketIds[0],
            buys: [
              { price: '0.0000000000255', quantity: '0', isActive: false },
              {
                isActive: true,
                price: '0.0000000000254',
                quantity: '5000000000000000000',
              },
            ],
          },
        })
      },
    })
    const orderbooks = createClient(options).spot.subscribeOrderbook({
      marketId: SPOT_MARKET,
    })
    const received = []

    for await (const { buys, sells, sequence } of orderbooks) {
      received.push({
        sequence,
        buys: buys.map(({ price, quantity }) => [price, quantity]),
        sells: sells.map(({ price, quantity }) => [price, quantity]),
      })

      if (sequence === 8n) {
        break
      }
    }

    expect(received).toEqual([
      { sequence: 7n, buys: [['25.5', '3']], sells: [['26', '1']] },
      { sequence: 8n, buys: [['25.4', '5']], sells: [['26', '1']] },
    ])
    expect(signals.map((signal) => signal?.aborted)).toEqual([true])
  })

  it('subscribes to positions and to the portfolio of an account', async () => {
    const requests: object[] = []
    const { options } = createBackend({
      StreamPositionsV2: (request, send) => {
        requests.push(request)
        send({
          position: {
            ticker: 'INJ/USDT PERP',
            marketId: DERIVATIVE_MARKET,
            subaccountId: SUBACCOUNT,
            direction: 'long',
            quantity: '10',
            entryPrice: '25500000',
            margin: '51000000',
            liquidationPrice: '20800000',
            markPrice: '26000000',
            updatedAt: 1_700_000_000_000n,
          },
        })
      },
      StreamAccountPortfolio: (request, send) => {
        requests.push(request)
        send({
          type: 'total_balances',
          denom: 'usdt',
          amount: '7.10',
          subaccountId: SUBACCOUNT,
          timestamp: 1_700_000_000_000n,
        })
      },
    })
    const client = createClient(options)

    expect(
      await readFirst(
        client.derivatives.subscribePositions({ accountAddress: PRIMARY }),
      ),
    ).toMatchObject({
      margin: '51',
      markPrice: '26',
      quantity: '10',
      entryPrice: '25.5',
      direction: 'long',
    })
    expect(
      await readFirst(
        client.portfolio.subscribePortfolio({ address: PRIMARY }),
      ),
    ).toEqual({
      denom: 'usdt',
      amount: '7.1',
      type: 'totalBalance',
      subaccountId: SUBACCOUNT,
      timestamp: 1_700_000_000_000,
    })
    expect(requests).toMatchObject([
      { accountAddress: PRIMARY },
      { accountAddress: PRIMARY },
    ])
  })
})
