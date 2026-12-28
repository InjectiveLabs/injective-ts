import { RpcError } from '@protobuf-ts/runtime-rpc'
import { it, vi, expect, describe, afterEach, beforeEach } from 'vitest'
import {
  MsgCancelSpotOrder,
  MsgBatchUpdateOrders,
  MsgCreateSpotLimitOrder,
  MsgCreateSpotMarketOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { spot } from './decorator.js'
import { listOrders } from './listOrders.js'
import { listTrades } from './listTrades.js'
import { cancelOrder } from './cancelOrder.js'
import { fetchMarket } from './fetchMarket.js'
import { spotMarkets } from './marketCache.js'
import { fetchMarkets } from './fetchMarkets.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { subscribeTrades } from './subscribeTrades.js'
import { subscribeOrders } from './subscribeOrders.js'
import { placeMarketOrder } from './placeMarketOrder.js'
import { batchUpdateOrders } from './batchUpdateOrders.js'
import { subscribeOrderbook } from './subscribeOrderbook.js'
import { prepareCancelOrder } from './prepareCancelOrder.js'
import { getSubaccountId } from '../../encoding/subaccount.js'
import { shiftDecimalString } from '../../encoding/trading.js'
import { take, createStreamingChain } from '../trading/testing.js'
import { preparePlaceLimitOrder } from './preparePlaceLimitOrder.js'
import { preparePlaceMarketOrder } from './preparePlaceMarketOrder.js'
import { prepareBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import { placeLimitOrder, PlaceSpotLimitOrderError } from './placeLimitOrder.js'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  ChainError,
  StreamError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
} from '../../errors/index.js'
import type { RpcHandler } from '../testing.js'

const MARKET_ID = `0x${'a1'.repeat(32)}`
const OTHER_MARKET_ID = `0x${'b2'.repeat(32)}`
const UNKNOWN_MARKET_ID = `0x${'c3'.repeat(32)}`
const ORDER_HASH = `0x${'d4'.repeat(32)}`
const OTHER = 'inj1cml96vmptgw99syqrrz8az79xer2pcgp0a885r'
const { address: SENDER } = await signer.getAccount()
const DEFAULT_SUBACCOUNT = getSubaccountId(SENDER, 0)
const SUBACCOUNT = getSubaccountId(SENDER, 1)
const FOREIGN_SUBACCOUNT = getSubaccountId(OTHER, 1)
const SIMULATED_TX = { timeoutHeight: 50n, gas: { price: 1n } }

const BASE_DECIMALS = 18
const QUOTE_DECIMALS = 6

const chainPrice = (price: string) =>
  shiftDecimalString(price, QUOTE_DECIMALS - BASE_DECIMALS)

const chainQuantity = (quantity: string) =>
  shiftDecimalString(quantity, BASE_DECIMALS)

const wire = (value: string) => shiftDecimalString(value, 18)

const market = (marketId = MARKET_ID, tickSize = '0.001') => ({
  marketId,
  ticker: 'INJ/USDT',
  marketStatus: 'active',
  baseDenom: 'inj',
  quoteDenom: 'usdt',
  baseTokenMeta: { decimals: BASE_DECIMALS },
  quoteTokenMeta: { decimals: QUOTE_DECIMALS },
  makerFeeRate: '-0.0001',
  takerFeeRate: '0.001',
  minPriceTickSize: chainPrice(tickSize),
  minQuantityTickSize: chainQuantity('0.01'),
  minNotional: '1000000',
})

const TICKS = {
  minPriceTickSize: '0.001',
  minQuantityTickSize: '0.01',
}

const Market: RpcHandler = ({ marketId }) => ({ market: market(marketId) })

const changingMarket = (...tickSizes: string[]): RpcHandler => {
  let count = 0

  return ({ marketId }) => ({
    market: market(marketId, tickSizes[count++] ?? tickSizes.at(-1)),
  })
}

const tickError = (tickSize: string) =>
  `price 25.001 must be a multiple of the minimum price tick size ${tickSize}`

const count = (methods: string[], method: string) =>
  methods.filter((name) => name === method).length

const order = (fields: object = {}) => ({
  marketId: MARKET_ID,
  orderHash: ORDER_HASH,
  subaccountId: SUBACCOUNT,
  orderSide: 'buy',
  price: chainPrice('25.5'),
  quantity: chainQuantity('10'),
  unfilledQuantity: chainQuantity('4'),
  feeRecipient: SENDER,
  state: 'partial_filled',
  createdAt: 1_700_000_000_000n,
  updatedAt: 1_700_000_001_000n,
  txHash: `0x${'0'.repeat(64)}`,
  cid: 'mine',
  ...fields,
})

const trade = (fields: object = {}) => ({
  tradeId: '7_0',
  marketId: MARKET_ID,
  orderHash: ORDER_HASH,
  subaccountId: SUBACCOUNT,
  tradeDirection: 'sell',
  executionSide: 'taker',
  tradeExecutionType: 'market',
  price: {
    price: chainPrice('25.5'),
    quantity: chainQuantity('0.5'),
    timestamp: 1_700_000_000_000n,
  },
  fee: '12750',
  feeRecipient: SENDER,
  executedAt: 1_700_000_000_000n,
  ...fields,
})

const ORDER_REQUEST = {
  marketId: MARKET_ID,
  orderType: 'buy',
  price: '25.0019',
  quantity: '10.019',
} as const

describe('fetchMarket', () => {
  it('converts the tick sizes to human-readable ones', async () => {
    const { reader } = createTestChain({ Market })

    expect(await fetchMarket(reader, { marketId: MARKET_ID })).toEqual({
      ...TICKS,
      marketId: MARKET_ID,
      baseDecimals: BASE_DECIMALS,
      quoteDecimals: QUOTE_DECIMALS,
      ticker: 'INJ/USDT',
      marketStatus: 'active',
      baseDenom: 'inj',
      quoteDenom: 'usdt',
      makerFeeRate: '-0.0001',
      takerFeeRate: '0.001',
      minNotional: '1',
    })
  })

  it.each([
    ['NOT_FOUND', 'no such market'],
    ['INTERNAL', 'failed to get market: object not found'],
  ])('resolves with undefined after %s', async (code, message) => {
    const { reader } = createTestChain({
      Market: () => {
        throw new RpcError(message, code)
      },
    })

    expect(await fetchMarket(reader, { marketId: MARKET_ID })).toBeUndefined()
  })

  it('throws other failures', async () => {
    const { reader } = createTestChain({
      Market: () => {
        throw new RpcError('database is down', 'INTERNAL')
      },
    })
    const error = await catchError(() =>
      fetchMarket(reader, { marketId: MARKET_ID }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
  })

  it('never guesses missing decimals', async () => {
    const { reader } = createTestChain({
      Market: () => ({ market: { ...market(), quoteTokenMeta: undefined } }),
    })

    expect(await fetchMarket(reader, { marketId: MARKET_ID })).toBeUndefined()
  })

  it('checks the id before the request', async () => {
    const { calls, reader } = createTestChain({ Market })
    const error = await catchError(() => fetchMarket(reader, { marketId: '1' }))

    expect(error).toMatchObject({ issues: [{ path: 'marketId' }] })
    expect(calls).toEqual([])
  })
})

describe('fetchMarkets', () => {
  it('filters on the server', async () => {
    const { calls, reader } = createTestChain({
      Markets: () => ({
        markets: [market(), { ...market(OTHER_MARKET_ID), marketStatus: 'x' }],
      }),
    })
    const markets = await fetchMarkets(reader, {
      marketStatus: 'paused',
      quoteDenom: 'usdt',
    })

    expect(markets.map(({ marketStatus }) => marketStatus)).toEqual([
      'active',
      'unspecified',
    ])
    expect(calls[0]!.request).toMatchObject({
      marketStatus: 'paused',
      quoteDenom: 'usdt',
    })
  })

  it('leaves out a market without the decimals of its tokens', async () => {
    const { reader } = createTestChain({
      Markets: () => ({
        markets: [
          { ...market(OTHER_MARKET_ID), baseTokenMeta: undefined },
          market(),
        ],
      }),
    })
    const markets = await fetchMarkets(reader)

    expect(markets.map(({ marketId }) => marketId)).toEqual([MARKET_ID])
  })

  it('has a default only without them', async () => {
    const { calls, reader } = createTestChain({ Markets: () => ({}) })

    await fetchMarkets(reader)
    await fetchMarkets(reader, { marketStatuses: ['paused', 'expired'] })
    await fetchMarkets(reader, {
      marketStatus: 'active',
      marketStatuses: ['paused', 'expired'],
    })

    expect(calls.map(({ request }) => request)).toMatchObject([
      { marketStatus: 'active', marketStatuses: [] },
      { marketStatus: '', marketStatuses: ['paused', 'expired'] },
      { marketStatus: '', marketStatuses: ['paused', 'expired'] },
    ])
  })

  it('rejects an empty list', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      fetchMarkets(reader, { marketStatuses: [] }),
    )

    expect(error).toMatchObject({ issues: [{ path: 'marketStatuses' }] })
    expect(calls).toEqual([])
  })
})

describe('fetchOrderbook', () => {
  const OrderbookV2: RpcHandler = () => {
    throw new RpcError('market orderbook not found', 'NOT_FOUND')
  }

  it('is empty for a market without an orderbook yet', async () => {
    const { reader } = createTestChain({ Market, OrderbookV2 })

    expect(await fetchOrderbook(reader, { marketId: MARKET_ID })).toEqual({
      marketId: MARKET_ID,
      sequence: 0n,
      buys: [],
      sells: [],
    })
  })

  it('rejects an unknown market', async () => {
    const { reader } = createTestChain({ OrderbookV2, Market: () => ({}) })
    const error = await catchError(() =>
      fetchOrderbook(reader, { marketId: MARKET_ID }),
    )

    expect(error).toBeInstanceOf(ValidationError)
  })

  it('throws other failures', async () => {
    const { reader } = createTestChain({
      Market,
      OrderbookV2: () => {
        throw new RpcError('database is down', 'INTERNAL')
      },
    })
    const error = await catchError(() =>
      fetchOrderbook(reader, { marketId: MARKET_ID }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
  })

  it('returns human-readable levels and looks the market up once', async () => {
    const { reader, methods } = createTestChain({
      Market,
      OrderbookV2: () => ({
        orderbook: {
          sequence: 9n,
          sells: [],
          buys: [
            {
              price: chainPrice('25.5'),
              quantity: chainQuantity('3'),
              timestamp: 5n,
            },
          ],
        },
      }),
    })
    const orderbook = await fetchOrderbook(reader, { marketId: MARKET_ID })

    await fetchOrderbook(reader, { marketId: MARKET_ID })

    expect(orderbook).toEqual({
      marketId: MARKET_ID,
      sequence: 9n,
      sells: [],
      buys: [{ price: '25.5', quantity: '3', timestamp: 5 }],
    })
    expect(count(methods(), 'Market')).toBe(1)
  })
})

describe('listOrders', () => {
  const stored = ['1', '2', '3', '4', '5'].map((cid) => order({ cid }))
  const Orders: RpcHandler = ({ skip, limit }) => ({
    orders: stored.slice(Number(skip), Number(skip) + limit),
  })

  it('returns human-readable orders', async () => {
    const { reader } = createTestChain({ Orders, Market })
    const { items } = await listOrders(reader).firstPage()

    expect(items[0]).toEqual({
      marketId: MARKET_ID,
      orderHash: ORDER_HASH,
      subaccountId: SUBACCOUNT,
      orderSide: 'buy',
      price: '25.5',
      quantity: '10',
      unfilledQuantity: '4',
      feeRecipient: SENDER,
      state: 'partialFilled',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_001_000,
      cid: '1',
    })
  })

  it('walks the pages until one is not full', async () => {
    const { calls, reader } = createTestChain({ Orders, Market })
    const pages: (string | undefined)[][] = []

    for await (const { items } of listOrders(reader, { limit: 2 })) {
      pages.push(items.map(({ cid }) => cid))
    }

    expect(pages).toEqual([['1', '2'], ['3', '4'], ['5']])
    expect(
      calls.flatMap(({ method, request }) =>
        method === 'Orders' ? [request.skip] : [],
      ),
    ).toEqual([0n, 2n, 4n])
  })

  it('resumes from a cursor, but only for the same query', async () => {
    const { reader } = createTestChain({ Orders, Market })
    const query = { limit: 2, marketId: MARKET_ID }
    const { nextCursor: cursor } = await listOrders(reader, query).firstPage()
    const next = await listOrders(reader, { ...query, cursor }).firstPage()
    const error = await catchError(() =>
      listOrders(reader, { ...query, cursor, orderSide: 'buy' }).firstPage(),
    )

    expect(next.items.map(({ cid }) => cid)).toEqual(['3', '4'])
    expect(error).toBeInstanceOf(ValidationError)
  })

  it('skips unknown markets without ending early', async () => {
    const orders = [
      order({ cid: 'a', marketId: UNKNOWN_MARKET_ID }),
      order({ cid: 'b', marketId: UNKNOWN_MARKET_ID }),
      order({ cid: 'c' }),
      order({ cid: 'd', marketId: UNKNOWN_MARKET_ID }),
      order({ cid: 'e' }),
    ]
    const { reader } = createTestChain({
      Orders: ({ skip, limit }) => ({
        orders: orders.slice(Number(skip), Number(skip) + limit),
      }),
      Markets: () => ({ markets: [market()] }),
      Market: ({ marketId }) =>
        marketId === MARKET_ID ? { market: market() } : {},
    })
    const pages: (string | undefined)[][] = []

    for await (const { items } of listOrders(reader, { limit: 2 })) {
      pages.push(items.map(({ cid }) => cid))
    }

    expect(pages).toEqual([[], ['c'], ['e']])
  })

  it('loads several markets of any status with one request', async () => {
    const { calls, reader, methods } = createTestChain({
      Orders: () => ({
        orders: [order(), order({ marketId: OTHER_MARKET_ID })],
      }),
      Markets: () => ({
        markets: [
          market(),
          { ...market(OTHER_MARKET_ID), marketStatus: 'paused' },
        ],
      }),
    })
    const { items } = await listOrders(reader).firstPage()

    expect(items).toHaveLength(2)
    expect(methods()).toEqual(['Orders', 'Markets'])
    expect(calls[1]!.request).toMatchObject({
      marketStatus: '',
      marketStatuses: [
        'active',
        'paused',
        'expired',
        'suspended',
        'demolished',
      ],
    })
  })

  it('sends a single market in the field for one', async () => {
    const { calls, reader } = createTestChain({ Orders: () => ({}) })

    await listOrders(reader, { marketIds: [MARKET_ID] }).firstPage()
    await listOrders(reader, {
      marketId: MARKET_ID,
      marketIds: [OTHER_MARKET_ID],
    }).firstPage()

    expect(calls.map(({ request }) => request)).toMatchObject([
      { marketId: MARKET_ID, marketIds: [] },
      { marketId: '', marketIds: [MARKET_ID, OTHER_MARKET_ID] },
    ])
  })

  it.each([{ limit: 101 }, { limit: 0 }, { marketIds: [] }])(
    'rejects %o',
    async (request) => {
      const { calls, reader } = createTestChain()
      const error = await catchError(() => listOrders(reader, request))

      expect(error).toBeInstanceOf(ValidationError)
      expect(calls).toEqual([])
    },
  )
})

describe('listTrades', () => {
  it('skips the trades of unknown markets', async () => {
    const { reader } = createTestChain({
      Market: () => ({}),
      Trades: () => ({ trades: [trade()] }),
    })
    const page = await listTrades(reader, {
      limit: 1,
      accountAddress: SENDER,
    }).firstPage()

    expect(page.items).toEqual([])
    expect(page.nextCursor).toBeDefined()
  })

  it('returns human-readable trades', async () => {
    const { calls, reader } = createTestChain({
      Market,
      Trades: () => ({ trades: [trade()] }),
    })
    const { items, nextCursor } = await listTrades(reader, {
      limit: 1_000,
      accountAddress: SENDER,
    }).firstPage()

    expect(nextCursor).toBeUndefined()
    expect(calls[0]!.request).toMatchObject({
      limit: 1_000,
      accountAddress: SENDER,
    })
    expect(items).toEqual([
      {
        tradeId: '7_0',
        marketId: MARKET_ID,
        orderHash: ORDER_HASH,
        subaccountId: SUBACCOUNT,
        direction: 'sell',
        executionSide: 'taker',
        executionType: 'market',
        price: '25.5',
        quantity: '0.5',
        fee: '0.01275',
        feeRecipient: SENDER,
        executedAt: 1_700_000_000_000,
      },
    ])
  })

  it('takes only a cid', async () => {
    const { calls, reader } = createTestChain({
      Market,
      Trades: () => ({ trades: [trade({ cid: 'mine' })] }),
    })
    const { items } = await listTrades(reader, { cid: 'mine' }).firstPage()

    expect(items).toMatchObject([{ cid: 'mine' }])
    expect(calls[0]!.request).toMatchObject({ cid: 'mine', marketId: '' })
  })

  it.each([
    [{}, 'marketId'],
    [{ marketId: MARKET_ID, limit: 1_001 }, 'limit'],
  ])('rejects %o', async (request, path) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() => listTrades(reader, request))

    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })
})

describe('preparePlaceLimitOrder', () => {
  it('rounds down to the tick sizes and fills in the defaults', async () => {
    const { reader } = createTestChain({ Market })
    const msg = await preparePlaceLimitOrder(reader, {
      ...ORDER_REQUEST,
      sender: SENDER,
      cid: 'mine',
      expirationBlock: 99n,
    })

    expect(MsgCreateSpotLimitOrder.fromBinary(msg.value)).toMatchObject({
      sender: SENDER,
      order: {
        marketId: MARKET_ID,
        orderType: 1,
        expirationBlock: 99n,
        orderInfo: {
          subaccountId: DEFAULT_SUBACCOUNT,
          price: wire('25.001'),
          quantity: wire('10.01'),
          cid: 'mine',
        },
      },
    })
  })

  it.each([
    [{ skipRounding: true }, '25.0019', '10.019'],
    [{ market: TICKS }, '25.001', '10.01'],
  ])('needs no request with %o', async (fields, price, quantity) => {
    const { calls, reader } = createTestChain()
    const msg = await preparePlaceLimitOrder(reader, {
      ...ORDER_REQUEST,
      ...fields,
      sender: SENDER,
    })
    const { order: sent } = MsgCreateSpotLimitOrder.fromBinary(msg.value)

    expect(sent?.orderInfo).toMatchObject({
      price: wire(price),
      quantity: wire(quantity),
    })
    expect(calls).toEqual([])
  })

  it.each([
    ['buy', '25.001'],
    ['buyPostOnly', '25.001'],
    ['sell', '25.002'],
    ['sellPostOnly', '25.002'],
  ] as const)('keeps the limit price of a %s', async (orderType, price) => {
    const { reader } = createTestChain({ Market })
    const msg = await preparePlaceLimitOrder(reader, {
      ...ORDER_REQUEST,
      orderType,
      sender: SENDER,
    })
    const { order: sent } = MsgCreateSpotLimitOrder.fromBinary(msg.value)

    expect(sent?.orderInfo).toMatchObject({
      price: wire(price),
      quantity: wire('10.01'),
    })
  })

  it('gives each caller of a shared lookup its own timeout', async () => {
    const { promise, resolve } = Promise.withResolvers<object>()
    const { reader, methods } = createTestChain({ Market: () => promise })
    const request = { ...ORDER_REQUEST, sender: SENDER }
    const patient = preparePlaceLimitOrder(reader, request)
    const error = await catchError(() =>
      preparePlaceLimitOrder(reader, request, { timeout: 5 }),
    )

    resolve({ market: market() })

    expect(error).toBeInstanceOf(TimeoutError)
    expect(await patient).toHaveProperty('typeUrl')
    expect(methods()).toEqual(['Market'])
  })

  it('looks a market up once, until it is invalidated', async () => {
    const { reader, methods } = createTestChain({ Market })
    const request = { ...ORDER_REQUEST, sender: SENDER }

    await Promise.all([
      preparePlaceLimitOrder(reader, request),
      preparePlaceLimitOrder(reader, request),
    ])
    await preparePlaceLimitOrder(reader, request)
    expect(methods()).toEqual(['Market'])

    spotMarkets.invalidate(reader, [MARKET_ID])
    await preparePlaceLimitOrder(reader, request)
    expect(methods()).toEqual(['Market', 'Market'])
  })

  it('does not remember a failed lookup', async () => {
    let isDown = true
    const { reader } = createTestChain({
      Market: (request) => {
        if (isDown) {
          throw new RpcError('forbidden', 'PERMISSION_DENIED')
        }

        return Market(request)
      },
    })
    const request = { ...ORDER_REQUEST, sender: SENDER }

    await catchError(() => preparePlaceLimitOrder(reader, request))
    isDown = false

    expect(await preparePlaceLimitOrder(reader, request)).toHaveProperty(
      'typeUrl',
    )
  })

  it('rejects an unknown market', async () => {
    const { reader } = createTestChain({ Market: () => ({}) })
    const error = await catchError(() =>
      preparePlaceLimitOrder(reader, {
        ...ORDER_REQUEST,
        sender: SENDER,
        marketId: UNKNOWN_MARKET_ID,
      }),
    )

    expect(error).toMatchObject({
      name: 'ValidationError',
      issues: [{ path: 'marketId' }],
    })
  })

  it.each([
    [{ orderType: 'stopBuy' }, 'orderType'],
    [{ orderType: 'takeSell' }, 'orderType'],
    [{ orderType: 'buyAtomic' }, 'orderType'],
    [{ cid: 'x'.repeat(37) }, 'cid'],
    [{ price: '0' }, 'price'],
    [{ quantity: '-1' }, 'quantity'],
    [{ marketId: '0x1' }, 'marketId'],
    [{ feeRecipient: 'nope' }, 'feeRecipient'],
    [{ expirationBlock: 0n }, 'expirationBlock'],
    [{ expirationBlock: 2n ** 63n }, 'expirationBlock'],
    [{ strictTick: true, price: `0.${'1'.repeat(19)}` }, 'price'],
    [{ skipRounding: true, quantity: `0.${'1'.repeat(19)}` }, 'quantity'],
    [{ subaccountId: '1' }, 'subaccountId'],
    [{ subaccountId: FOREIGN_SUBACCOUNT }, 'subaccountId'],
  ])('rejects %o before the first request', async (fields, path) => {
    const { calls, reader } = createTestChain({ Market })
    const error = await catchError(() =>
      preparePlaceLimitOrder(reader, {
        ...ORDER_REQUEST,
        sender: SENDER,
        ...(fields as object),
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })
})

describe('preparePlaceMarketOrder', () => {
  it('can be atomic', async () => {
    const { reader } = createTestChain({ Market })
    const msg = await preparePlaceMarketOrder(reader, {
      ...ORDER_REQUEST,
      sender: SENDER,
      orderType: 'buyAtomic',
      feeRecipient: OTHER,
      subaccountId: SUBACCOUNT,
    })

    expect(MsgCreateSpotMarketOrder.fromBinary(msg.value)).toMatchObject({
      order: {
        orderType: 9,
        orderInfo: { feeRecipient: OTHER, subaccountId: SUBACCOUNT },
      },
    })
  })

  it('can not be post-only', async () => {
    const { reader } = createTestChain({ Market })
    const request = { ...ORDER_REQUEST, orderType: 'buyPostOnly' }
    const error = await catchError(() =>
      preparePlaceMarketOrder(reader, request as never),
    )

    expect(error).toMatchObject({ issues: [{ path: 'orderType' }] })
  })
})

describe('prepareCancelOrder', () => {
  it.each([{ orderHash: ORDER_HASH }, { cid: 'mine' }])(
    'takes %o',
    async (id) => {
      const { calls, reader } = createTestChain()
      const msg = await prepareCancelOrder(reader, {
        ...id,
        sender: SENDER,
        marketId: MARKET_ID,
      })

      expect(MsgCancelSpotOrder.fromBinary(msg.value)).toEqual({
        cid: '',
        orderHash: '',
        ...id,
        sender: SENDER,
        marketId: MARKET_ID,
        subaccountId: DEFAULT_SUBACCOUNT,
      })
      expect(calls).toEqual([])
    },
  )

  it('needs an id', async () => {
    const error = await catchError(() =>
      prepareCancelOrder(createTestChain().reader, {
        sender: SENDER,
        marketId: MARKET_ID,
      }),
    )

    expect(error).toMatchObject({ issues: [{ path: 'orderHash' }] })
  })
})

describe('prepareBatchUpdateOrders', () => {
  const prepare = async (request: object, handlers = { Market }) => {
    const chain = createTestChain(handlers)
    const msg = await prepareBatchUpdateOrders(chain.reader, {
      sender: SENDER,
      ...request,
    })

    return {
      methods: chain.methods(),
      message: MsgBatchUpdateOrders.fromBinary(msg.value),
    }
  }

  it('puts everything in one message', async () => {
    const { message, methods } = await prepare({
      subaccountId: SUBACCOUNT,
      cancelAllMarketIds: [OTHER_MARKET_ID],
      cancelOrders: [{ marketId: MARKET_ID, cid: 'old' }],
      createLimitOrders: [
        { ...ORDER_REQUEST, orderType: 'sellPostOnly' },
        { ...ORDER_REQUEST, subaccountId: DEFAULT_SUBACCOUNT },
      ],
      createMarketOrders: [ORDER_REQUEST],
    })

    expect(methods).toEqual(['Market'])
    expect(message).toMatchObject({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      spotMarketIdsToCancelAll: [OTHER_MARKET_ID],
      spotOrdersToCancel: [
        { marketId: MARKET_ID, subaccountId: SUBACCOUNT, cid: 'old' },
      ],
      spotOrdersToCreate: [
        {
          orderType: 8,
          orderInfo: { subaccountId: SUBACCOUNT, price: wire('25.002') },
        },
        { orderType: 1, orderInfo: { subaccountId: DEFAULT_SUBACCOUNT } },
      ],
      spotMarketOrdersToCreate: [
        { orderType: 1, orderInfo: { subaccountId: SUBACCOUNT } },
      ],
    })
  })

  it('has a subaccount of its own only to cancel all orders', async () => {
    const { message } = await prepare({
      subaccountId: SUBACCOUNT,
      cancelOrders: [{ marketId: MARKET_ID, cid: 'old' }],
    })

    expect(message.subaccountId).toBe('')
    expect(message.spotOrdersToCancel[0]!.subaccountId).toBe(SUBACCOUNT)
  })

  it.each([
    [{}, ''],
    [{ cancelOrders: [{ marketId: MARKET_ID }] }, 'cancelOrders.0.orderHash'],
    [
      {
        cancelAllMarketIds: [MARKET_ID],
        cancelOrders: [{ marketId: MARKET_ID, cid: 'old' }],
      },
      'cancelOrders.0',
    ],
    [
      { createLimitOrders: [{ ...ORDER_REQUEST, orderType: 'sellAtomic' }] },
      'createLimitOrders.0.orderType',
    ],
    [
      {
        createMarketOrders: [
          ORDER_REQUEST,
          { ...ORDER_REQUEST, subaccountId: FOREIGN_SUBACCOUNT },
        ],
      },
      'createMarketOrders.1.subaccountId',
    ],
    [
      {
        createLimitOrders: [
          { ...ORDER_REQUEST, strictTick: true, market: TICKS },
        ],
      },
      'createLimitOrders.0.price',
    ],
    [
      {
        createLimitOrders: [
          ORDER_REQUEST,
          { ...ORDER_REQUEST, strictTick: true, price: `0.${'1'.repeat(19)}` },
        ],
      },
      'createLimitOrders.1.price',
    ],
  ])('rejects %o before the first request', async (request, path) => {
    const { calls, reader } = createTestChain({ Market })
    const error = await catchError(() =>
      prepareBatchUpdateOrders(reader, {
        sender: SENDER,
        ...(request as object),
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })

  it('cancels all orders of a market once', async () => {
    const { message } = await prepare({
      cancelAllMarketIds: [MARKET_ID, OTHER_MARKET_ID, MARKET_ID],
    })

    expect(message.spotMarketIdsToCancelAll).toEqual([
      MARKET_ID,
      OTHER_MARKET_ID,
    ])
  })
})

describe('placeLimitOrder', () => {
  const REQUEST = { ...ORDER_REQUEST, price: '25.001', quantity: '10.01' }

  const sentPrices = (chain: ReturnType<typeof createTestChain>) =>
    chain.accepted.map(({ body }) => {
      const { value } = body.messages[0]!

      return MsgCreateSpotLimitOrder.fromBinary(value).order?.orderInfo?.price
    })

  const warmUp = (chain: ReturnType<typeof createTestChain>) =>
    preparePlaceLimitOrder(chain.reader, { ...REQUEST, sender: SENDER })

  it('resolves with a receipt or a handle', async () => {
    const chain = createTestChain({ Market })
    const receipt = await placeLimitOrder(chain.connect(), REQUEST, FIXED_TX)
    const handle = await placeLimitOrder(chain.connect(), REQUEST, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect(await handle.waitForInclusion()).toMatchObject({
      txHash: handle.txHash,
    })
    expect(sentPrices(chain)).toEqual([wire('25.001'), wire('25.001')])
  })

  it('refreshes the market when a strict price does not fit', async () => {
    const chain = createTestChain({ Market: changingMarket('0.01', '0.001') })

    await warmUp(chain)
    await placeLimitOrder(
      chain.connect(),
      { ...REQUEST, strictTick: true },
      FIXED_TX,
    )

    expect(count(chain.methods(), 'Market')).toBe(2)
    expect(sentPrices(chain)).toEqual([wire('25.001')])
  })

  it('gives up when the price does not fit the current ticks', async () => {
    const chain = createTestChain({ Market: changingMarket('0.01') })
    const error = await catchError(() =>
      placeLimitOrder(
        chain.connect(),
        { ...REQUEST, strictTick: true },
        FIXED_TX,
      ),
    )

    expect(error).toMatchObject({
      name: 'ValidationError',
      issues: [{ path: 'price' }],
    })
    expect(chain.methods()).toEqual(['Market', 'Market'])
  })

  const rejectTick =
    (tickSize: string, isRejected: (count: number) => boolean) =>
    (attempts: { count: number }): RpcHandler =>
    () => {
      if (isRejected(attempts.count++)) {
        throw new RpcError(tickError(tickSize), 'UNKNOWN')
      }

      return { gasInfo: { gasUsed: 1n, gasWanted: 1n } }
    }

  it('rounds again when the simulation reports other ticks', async () => {
    const attempts = { count: 0 }
    const chain = createTestChain({
      Market: changingMarket('0.001', '0.01'),
      Simulate: rejectTick('0.01', (attempt) => attempt === 0)(attempts),
    })
    const onStatus = vi.fn()

    await warmUp(chain)
    await placeLimitOrder(chain.connect(), REQUEST, {
      ...SIMULATED_TX,
      onStatus,
    })

    expect(attempts.count).toBe(2)
    expect(count(chain.methods(), 'Market')).toBe(2)
    expect(count(chain.methods(), 'BroadcastTx')).toBe(1)
    expect(sentPrices(chain)).toEqual([wire('25')])
    expect(onStatus).toHaveBeenCalled()
  })

  it('tries again only once', async () => {
    const attempts = { count: 0 }
    const chain = createTestChain({
      Market,
      Simulate: rejectTick('0.01', () => true)(attempts),
    })
    const error = await catchError(() =>
      placeLimitOrder(chain.connect(), REQUEST, SIMULATED_TX),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(attempts.count).toBe(2)
    expect(chain.accepted).toEqual([])
  })

  it.each([{ skipRounding: true }, { market: TICKS }])(
    'does not try again with %o',
    async (fields) => {
      const attempts = { count: 0 }
      const chain = createTestChain({
        Simulate: rejectTick('0.01', () => true)(attempts),
      })

      await catchError(() =>
        placeLimitOrder(
          chain.connect(),
          { ...REQUEST, ...fields },
          SIMULATED_TX,
        ),
      )

      expect(attempts.count).toBe(1)
      expect(count(chain.methods(), 'Market')).toBe(0)
    },
  )

  it.each([
    [
      'the node',
      {
        BroadcastTx: () => ({
          txResponse: {
            code: 16,
            codespace: 'exchange',
            rawLog: tickError('0.01'),
          },
        }),
      },
    ],
    [
      'the block',
      {
        GetTx: ({ hash }: { hash: string }) => ({
          txResponse: {
            code: 16,
            txhash: hash,
            height: BLOCK_HEIGHT,
            codespace: 'exchange',
            rawLog: tickError('0.01'),
          },
        }),
      },
    ],
    [
      'the broadcast call',
      {
        BroadcastTx: () => {
          throw new RpcError(tickError('0.01'), 'UNKNOWN')
        },
      },
    ],
  ])('never sends again when %s rejects it', async (_name, handlers) => {
    const chain = createTestChain({ Market, ...handlers })
    const error = await catchError(() =>
      placeLimitOrder(chain.connect(), REQUEST, SIMULATED_TX),
    )

    expect(PlaceSpotLimitOrderError.isError(error)).toBe(true)
    expect(count(chain.methods(), 'BroadcastTx')).toBe(1)
    expect(count(chain.methods(), 'Market')).toBe(1)
  })

  it.each(['BroadcastTx', 'GetTx'])(
    'forgets the market when %s reports other ticks',
    async (method) => {
      const txResponse = {
        code: 16,
        height: BLOCK_HEIGHT,
        codespace: 'exchange',
        txhash: 'A'.repeat(64),
        rawLog: tickError('0.01'),
      }
      const chain = createTestChain({
        Market,
        [method]: () => ({ txResponse }),
      })
      const error = await catchError(() =>
        placeLimitOrder(chain.connect(), REQUEST, FIXED_TX),
      )

      await warmUp(chain)

      expect(error).toBeInstanceOf(ChainError)
      expect(count(chain.methods(), 'Market')).toBe(2)
      expect(count(chain.methods(), 'BroadcastTx')).toBe(1)
    },
  )

  it('forgets the market when a handle reports other ticks', async () => {
    const chain = createTestChain({
      Market,
      GetTx: ({ hash }: { hash: string }) => ({
        txResponse: {
          code: 16,
          txhash: hash,
          height: BLOCK_HEIGHT,
          codespace: 'exchange',
          rawLog: tickError('0.01'),
        },
      }),
    })
    const handle = await placeLimitOrder(chain.connect(), REQUEST, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(await catchError(() => handle.waitForInclusion())).toMatchObject({
      name: 'ChainError',
    })
    await warmUp(chain)
    expect(count(chain.methods(), 'Market')).toBe(2)
    expect(count(chain.methods(), 'BroadcastTx')).toBe(1)
  })

  it('ignores a status callback that rejects', async () => {
    const chain = createTestChain({ Market })
    const onStatus = vi.fn(() => Promise.reject(new Error('callback')))
    const receipt = await placeLimitOrder(chain.connect(), REQUEST, {
      ...FIXED_TX,
      onStatus,
    })

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect(onStatus).toHaveBeenCalled()
  })

  it('does not try again once it asked for a signature', async () => {
    const signDirect = vi.fn(() =>
      Promise.reject(new GrpcTransportError(tickError('0.01'))),
    )
    const chain = createTestChain({ Market })
    const context = chain.connect({
      signDirect,
      type: 'cosmos-direct',
      getAccount: () => signer.getAccount(),
    })

    await catchError(() => placeLimitOrder(context, REQUEST, SIMULATED_TX))

    expect(signDirect).toHaveBeenCalledTimes(1)
    expect(count(chain.methods(), 'Market')).toBe(1)
  })

  it('rejects another sender', async () => {
    const chain = createTestChain({ Market })
    const request = { ...REQUEST, sender: OTHER }
    const error = await catchError(() =>
      placeLimitOrder(chain.connect(), request),
    )

    expect(error).toMatchObject({ issues: [{ path: 'sender' }] })
    expect(chain.calls).toEqual([])
  })
})

describe('the other writes', () => {
  it.each([
    [
      'MsgCreateSpotMarketOrder',
      (context: ReturnType<ReturnType<typeof createTestChain>['connect']>) =>
        placeMarketOrder(context, ORDER_REQUEST, FIXED_TX),
    ],
    [
      'MsgCancelSpotOrder',
      (context: ReturnType<ReturnType<typeof createTestChain>['connect']>) =>
        cancelOrder(context, { marketId: MARKET_ID, cid: 'mine' }, FIXED_TX),
    ],
    [
      'MsgBatchUpdateOrders',
      (context: ReturnType<ReturnType<typeof createTestChain>['connect']>) =>
        batchUpdateOrders(
          context,
          { createLimitOrders: [ORDER_REQUEST] },
          FIXED_TX,
        ),
    ],
  ])('sends a %s', async (name, run) => {
    const chain = createTestChain({ Market })
    const receipt = await run(chain.connect())

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect(
      chain.accepted.flatMap(({ body }) =>
        body.messages.map(({ typeUrl }) => typeUrl),
      ),
    ).toEqual([`/injective.exchange.v2.${name}`])
  })
})

describe('streams', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const settle = async <T>(run: Promise<T>): Promise<T> => {
    const result = run.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )

    await vi.advanceTimersByTimeAsync(5_000)

    const outcome = await result

    if ('error' in outcome) {
      throw outcome.error
    }

    return outcome.value
  }

  const level = (price: string, quantity: string, isActive = true) => ({
    isActive,
    timestamp: 1n,
    price: chainPrice(price),
    quantity: chainQuantity(quantity),
  })

  const update = (sequence: bigint, sides: object = {}) => ({
    orderbookLevelUpdates: { sequence, marketId: MARKET_ID, ...sides },
  })

  const snapshots = (...books: { sequence: bigint }[]) => {
    let index = 0

    return () => ({ orderbook: books[index++] ?? books.at(-1) })
  }

  const book = (sequence: bigint, sides: object = {}) => ({
    sequence,
    buys: [level('24', '1'), level('25', '2')],
    sells: [level('27', '1'), level('26', '2')],
    ...sides,
  })

  const prices = (levels: readonly { readonly price: string }[]) =>
    levels.map(({ price }) => price)

  describe('subscribeOrderbook', () => {
    const REQUEST = { marketId: MARKET_ID }

    it('applies updates to a sorted snapshot, without the old ones', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(6n)) },
        [
          ({ send }) =>
            send(
              update(5n, { buys: [level('25', '0', false)] }),
              update(6n, { buys: [level('25', '0', false)] }),
              update(7n, {
                buys: [level('24.5', '3'), level('24', '0', false)],
                sells: [level('26', '9')],
              }),
            ),
        ],
      )
      const [first, second] = await settle(
        take(subscribeOrderbook(chain.reader, REQUEST), 2),
      )

      expect(first).toMatchObject({ sequence: 6n, marketId: MARKET_ID })
      expect(prices(first!.buys)).toEqual(['25', '24'])
      expect(prices(first!.sells)).toEqual(['26', '27'])
      expect(second!.sequence).toBe(7n)
      expect(prices(second!.buys)).toEqual(['25', '24.5'])
      expect(second!.sells).toMatchObject([
        { price: '26', quantity: '9' },
        { price: '27', quantity: '1' },
      ])
      expect(chain.connections[0]!.request).toEqual({ marketIds: [MARKET_ID] })
      expect(chain.connections[0]!.isClosed()).toBe(true)
      expect(count(chain.methods(), 'OrderbookV2')).toBe(1)
    })

    it('starts empty for a market without an orderbook yet', async () => {
      const chain = createStreamingChain(
        {
          Market,
          OrderbookV2: () => {
            throw new RpcError('market orderbook not found', 'NOT_FOUND')
          },
        },
        [({ send }) => send(update(1n, { buys: [level('25', '2')] }))],
      )
      const [first, second] = await settle(
        take(subscribeOrderbook(chain.reader, REQUEST), 2),
      )

      expect(first).toEqual({ ...REQUEST, sequence: 0n, buys: [], sells: [] })
      expect(second).toMatchObject({
        sequence: 1n,
        sells: [],
        buys: [{ price: '25', quantity: '2' }],
      })
      expect(count(chain.methods(), 'OrderbookV2')).toBe(1)
    })

    it('fails when the market is unknown', async () => {
      const { reader } = createStreamingChain({ Market: () => ({}) })
      const error = await catchError(() =>
        settle(take(subscribeOrderbook(reader, REQUEST), 1)),
      )

      expect(error).toBeInstanceOf(ValidationError)
    })

    it('keeps only the latest book for a slow reader', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n)) },
        [({ send }) => send(update(2n), update(3n), update(4n))],
      )
      const books = subscribeOrderbook(chain.reader, REQUEST)
      const iterator = books[Symbol.asyncIterator]()

      await settle(iterator.next())

      expect((await iterator.next()).value).toMatchObject({ sequence: 4n })
      await books.close()
    })

    it('connects before it loads the snapshot', async () => {
      const connectionsAtSnapshot: number[] = []
      const chain = createStreamingChain({
        Market,
        OrderbookV2: () => {
          connectionsAtSnapshot.push(chain.connections.length)

          return { orderbook: book(1n) }
        },
      })

      await settle(take(subscribeOrderbook(chain.reader, REQUEST), 1))

      expect(connectionsAtSnapshot).toEqual([1])
    })

    it('fills up the depth from the levels below', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n)) },
        [({ send }) => send(update(2n, { buys: [level('25', '0', false)] }))],
      )
      const [first, second] = await settle(
        take(subscribeOrderbook(chain.reader, { ...REQUEST, depth: 1 }), 2),
      )

      expect([first!, second!].map(({ buys }) => prices(buys))).toEqual([
        ['25'],
        ['24'],
      ])
    })

    it('loads the orderbook again after a gap', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n), book(4n)) },
        [({ send }) => send(update(2n), update(4n), update(5n))],
      )
      const items = await settle(
        take(subscribeOrderbook(chain.reader, REQUEST), 4),
      )

      expect(items.map(({ sequence }) => sequence)).toEqual([1n, 2n, 4n, 5n])
      expect(count(chain.methods(), 'OrderbookV2')).toBe(2)
      expect(chain.connections).toHaveLength(1)
    })

    it('waits for a snapshot that has caught up with a gap', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n), book(2n), book(7n)) },
        [({ send }) => send(update(8n))],
      )
      const items = await settle(
        take(subscribeOrderbook(chain.reader, REQUEST), 3),
      )

      expect(items.map(({ sequence }) => sequence)).toEqual([1n, 7n, 8n])
    })

    it('starts over after a reconnect, even at a lower sequence', async () => {
      const onReconnect = vi.fn()
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(9n), book(3n)) },
        [() => undefined, ({ send }) => send(update(4n))],
      )
      const items = take(
        subscribeOrderbook(chain.reader, REQUEST, { onReconnect }),
        3,
      )

      await vi.advanceTimersByTimeAsync(0)
      chain.connections[0]!.end()

      expect((await settle(items)).map(({ sequence }) => sequence)).toEqual([
        9n,
        3n,
        4n,
      ])
      expect(onReconnect).toHaveBeenCalledTimes(1)
      expect(count(chain.methods(), 'Market')).toBe(1)
    })

    it('forgets the updates of a connection that was lost', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n), book(3n)) },
        [({ send }) => send(update(100n))],
      )
      const items = take(subscribeOrderbook(chain.reader, REQUEST), 2)

      await vi.advanceTimersByTimeAsync(0)
      chain.connections[0]!.end()

      expect((await settle(items)).map(({ sequence }) => sequence)).toEqual([
        1n,
        3n,
      ])
    })

    it('notices an update from before the stream started', async () => {
      const chain = createStreamingChain({
        Market,
        OrderbookV2: snapshots(book(1n), book(2n)),
      })
      const books = subscribeOrderbook(chain.reader, REQUEST)
      const items = take(books, 2)

      await vi.advanceTimersByTimeAsync(1_999)
      expect(count(chain.methods(), 'OrderbookV2')).toBe(1)
      await vi.advanceTimersByTimeAsync(1)

      expect((await items).map(({ sequence }) => sequence)).toEqual([1n, 2n])
      expect(count(chain.methods(), 'OrderbookV2')).toBe(2)
    })

    it('does not check the snapshot once an update follows it', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n)) },
        [({ send }) => send(update(2n))],
      )
      const books = subscribeOrderbook(chain.reader, REQUEST)
      const items = take(books, 3)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(count(chain.methods(), 'OrderbookV2')).toBe(1)

      await books.close()

      expect((await items).map(({ sequence }) => sequence)).toEqual([1n, 2n])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('drops an active level without a quantity', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n)) },
        [({ send }) => send(update(2n, { buys: [level('25', '0')] }))],
      )
      const [, updated] = await settle(
        take(subscribeOrderbook(chain.reader, REQUEST), 2),
      )

      expect(prices(updated!.buys)).toEqual(['24'])
    })

    it('fails when the server refuses the stream', async () => {
      const chain = createStreamingChain(
        { Market, OrderbookV2: snapshots(book(1n)) },
        [({ fail }) => fail('NOT_FOUND')],
      )
      const error = await catchError(() =>
        settle(take(subscribeOrderbook(chain.reader, REQUEST), 5)),
      )

      expect(error).toBeInstanceOf(StreamError)
      expect(error).toMatchObject({ code: 'NOT_FOUND' })
    })

    it('checks the request right away', () => {
      const { reader } = createTestChain()

      expect(() => subscribeOrderbook(reader, { marketId: '1' })).toThrow(
        ValidationError,
      )
    })
  })

  it('subscribeOrders leaves out what the server did not filter', async () => {
    const txHash = `0x${'e5'.repeat(32)}`
    const chain = createStreamingChain({ Market }, [
      ({ send }) =>
        send(
          { order: order({ marketId: UNKNOWN_MARKET_ID }) },
          { order: order({ txHash, marketId: OTHER_MARKET_ID }) },
          { order: order({ state: 'canceled' }) },
        ),
    ])
    const items = await settle(
      take(
        subscribeOrders(chain.reader, {
          marketIds: [MARKET_ID, OTHER_MARKET_ID],
        }),
        2,
      ),
    )

    expect(items).toMatchObject([
      { txHash, marketId: OTHER_MARKET_ID, price: '25.5' },
      { marketId: MARKET_ID, state: 'canceled' },
    ])
    expect(items[1]).not.toHaveProperty('txHash')
    expect(chain.connections[0]).toMatchObject({
      method: 'StreamOrders',
      request: { marketIds: [MARKET_ID, OTHER_MARKET_ID] },
    })
  })

  it('skips the frames of unknown markets', async () => {
    const chain = createStreamingChain(
      {
        Market: ({ marketId }) =>
          marketId === MARKET_ID ? { market: market() } : {},
      },
      [
        ({ send }) =>
          send(
            { order: order({ marketId: UNKNOWN_MARKET_ID }) },
            { order: order({ cid: 'known' }) },
          ),
      ],
    )
    const items = await settle(take(subscribeOrders(chain.reader), 1))

    expect(items).toMatchObject([{ cid: 'known' }])
  })

  it('subscribeTrades goes on after a reconnect', async () => {
    const chain = createStreamingChain({ Market }, [
      ({ end, send }) => {
        send({ trade: trade({ tradeId: '1' }) })
        end()
      },
      ({ send }) => send({ trade: trade({ tradeId: '2' }) }),
    ])
    const items = await settle(
      take(
        subscribeTrades(chain.reader, {
          marketIds: [MARKET_ID],
          executionSide: 'taker',
        }),
        2,
      ),
    )

    expect(items.map(({ tradeId }) => tradeId)).toEqual(['1', '2'])
    expect(chain.connections.map(({ request }) => request)).toMatchObject([
      { marketId: MARKET_ID, executionSide: 'taker' },
      { marketId: MARKET_ID, executionSide: 'taker' },
    ])
  })
})

describe('spot', () => {
  const READ_ACTIONS = [
    'fetchMarket',
    'fetchMarkets',
    'fetchOrderbook',
    'listOrders',
    'listTrades',
    'prepareBatchUpdateOrders',
    'prepareCancelOrder',
    'preparePlaceLimitOrder',
    'preparePlaceMarketOrder',
    'subscribeOrderbook',
    'subscribeOrders',
    'subscribeTrades',
  ]

  it('can read and prepare, but not send without a signer', async () => {
    const scope = spot()(createTestChain({ Market }).reader)

    expect(Object.keys(scope)).toEqual(['spot'])
    expect(Object.keys(scope.spot).sort()).toEqual(READ_ACTIONS)
    expect(
      await scope.spot.fetchMarket({ marketId: MARKET_ID }),
    ).toHaveProperty('ticker', 'INJ/USDT')
  })

  it('sends with a signer', async () => {
    const chain = createTestChain({ Market })
    const scope = spot()(chain.connect())
    const { height } = await scope.spot.placeLimitOrder(ORDER_REQUEST, FIXED_TX)

    expect(height).toBe(BLOCK_HEIGHT)
    expect(Object.keys(scope.spot).sort()).toEqual(
      [
        ...READ_ACTIONS,
        'cancelOrder',
        'placeLimitOrder',
        'placeMarketOrder',
        'batchUpdateOrders',
      ].sort(),
    )
  })
})
