import { it, vi, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import {
  MarketsRequest,
  StreamOrdersRequest,
  StreamPositionsV2Request,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import {
  MsgBatchUpdateOrders,
  MsgCancelDerivativeOrder,
  MsgDecreasePositionMargin,
  MsgIncreasePositionMargin,
  MsgCreateDerivativeLimitOrder,
  MsgCreateDerivativeMarketOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { derivatives } from './decorator.js'
import { listOrders } from './listOrders.js'
import { listTrades } from './listTrades.js'
import { fetchMarket } from './fetchMarket.js'
import { cancelOrder } from './cancelOrder.js'
import { fetchMarkets } from './fetchMarkets.js'
import { listPositions } from './listPositions.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { increaseMargin } from './increaseMargin.js'
import { decreaseMargin } from './decreaseMargin.js'
import { derivativeMarkets } from './marketCache.js'
import { OrderType } from '../../encoding/trading.js'
import { subscribeOrders } from './subscribeOrders.js'
import { placeLimitOrder } from './placeLimitOrder.js'
import { placeMarketOrder } from './placeMarketOrder.js'
import { listFundingRates } from './listFundingRates.js'
import { batchUpdateOrders } from './batchUpdateOrders.js'
import { subscribeOrderbook } from './subscribeOrderbook.js'
import { subscribePositions } from './subscribePositions.js'
import { prepareCancelOrder } from './prepareCancelOrder.js'
import { signer, FIXED_TX, catchError } from '../testing.js'
import { createStreamingChain } from '../trading/testing.js'
import { getSubaccountId } from '../../encoding/subaccount.js'
import { preparePlaceLimitOrder } from './preparePlaceLimitOrder.js'
import { preparePlaceMarketOrder } from './preparePlaceMarketOrder.js'
import { prepareBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import {
  ChainError,
  StreamError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { RpcHandler } from '../testing.js'
import type { TxContext } from '../../tx/index.js'
import type { LimitOrderInput } from './orderInput.js'
import type { DecreaseMarginRequest } from './prepareDecreaseMargin.js'
import type { IncreaseMarginRequest } from './prepareIncreaseMargin.js'
import type {
  TxReceipt,
  Subscription,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

type PlaceOrder = (
  context: TxContext,
  request: any,
  options?: ExecuteTxOptions,
) => Promise<TxReceipt | BroadcastHandle>

type ChangeMargin = (
  context: TxContext,
  request: IncreaseMarginRequest & DecreaseMarginRequest,
  options?: ExecuteTxOptions,
) => Promise<TxReceipt | BroadcastHandle>

type PlaceOrderMessage =
  | typeof MsgCreateDerivativeLimitOrder
  | typeof MsgCreateDerivativeMarketOrder

const MARKET_ID = `0x${'a1'.repeat(32)}`
const OTHER_MARKET_ID = `0x${'b2'.repeat(32)}`
const ORDER_HASH = `0x${'c3'.repeat(32)}`
const STRANGER = `0x${'22'.repeat(20)}`
const { address: SENDER } = await signer.getAccount()
const SUBACCOUNT_ID = getSubaccountId(SENDER)
const TICK_MISMATCH =
  'price 25.55 must be a multiple of the minimum price tick size 0.1'

const wireMarket = {
  marketId: MARKET_ID,
  marketStatus: 'active',
  ticker: 'INJ/USDT PERP',
  oracleBase: 'INJ',
  oracleQuote: 'USDT',
  oracleType: 'pythpro',
  initialMarginRatio: '0.0500',
  maintenanceMarginRatio: '0.02',
  quoteDenom: 'usdt',
  quoteTokenMeta: { decimals: 6 },
  makerFeeRate: '-0.0001',
  takerFeeRate: '0.0005',
  isPerpetual: true,
  minPriceTickSize: '10000',
  minQuantityTickSize: '0.1',
  minNotional: '1000000',
  perpetualMarketInfo: {
    hourlyFundingRateCap: '0.000625',
    hourlyInterestRate: '0.00000416666',
    nextFundingTimestamp: 1_700_000_000n,
    fundingInterval: 3_600n,
  },
  perpetualMarketFunding: {
    cumulativeFunding: '2500000',
    lastFundingRate: '0.0001',
  },
}

const wireOrder = {
  orderHash: ORDER_HASH,
  orderSide: 'buy',
  marketId: MARKET_ID,
  subaccountId: SUBACCOUNT_ID,
  isReduceOnly: false,
  margin: '51000000',
  price: '25500000',
  quantity: '10',
  unfilledQuantity: '4',
  triggerPrice: '0',
  feeRecipient: SENDER,
  state: 'booked',
  createdAt: 1_700_000_000_000n,
  updatedAt: 1_700_000_000_001n,
  orderType: 'buy_po',
  isConditional: false,
  placedOrderHash: '',
  txHash: `0x${'0'.repeat(64)}`,
  cid: '',
}

const order = {
  marketId: MARKET_ID,
  subaccountId: SUBACCOUNT_ID,
  orderHash: ORDER_HASH,
  orderSide: 'buy',
  orderType: 'buyPostOnly',
  price: '25.5',
  quantity: '10',
  unfilledQuantity: '4',
  margin: '51',
  isReduceOnly: false,
  isConditional: false,
  state: 'booked',
  feeRecipient: SENDER,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_001,
}

const wirePosition = {
  ticker: 'INJ/USDT PERP',
  marketId: MARKET_ID,
  subaccountId: SUBACCOUNT_ID,
  direction: 'long',
  quantity: '10',
  entryPrice: '25500000',
  margin: '51000000',
  liquidationPrice: '20800000',
  markPrice: '26000000',
  updatedAt: 1_700_000_000_000n,
}

const position = {
  ticker: 'INJ/USDT PERP',
  marketId: MARKET_ID,
  subaccountId: SUBACCOUNT_ID,
  direction: 'long',
  quantity: '10',
  entryPrice: '25.5',
  margin: '51',
  liquidationPrice: '20.8',
  markPrice: '26',
  updatedAt: 1_700_000_000_000,
}

const wireTrade = {
  orderHash: ORDER_HASH,
  subaccountId: SUBACCOUNT_ID,
  marketId: MARKET_ID,
  tradeExecutionType: 'limitFill',
  isLiquidation: false,
  positionDelta: {
    tradeDirection: 'buy',
    executionPrice: '25500000',
    executionQuantity: '2',
    executionMargin: '10200000',
  },
  payout: '0',
  fee: '25500',
  executedAt: 1_700_000_000_000n,
  feeRecipient: SENDER,
  tradeId: '1_0',
  executionSide: 'maker',
  cid: 'mine',
  pnl: '',
}

const limitOrder: LimitOrderInput = {
  marketId: MARKET_ID,
  orderType: 'buy',
  price: '25.557',
  quantity: '10.09',
  margin: '60',
}

const servesMarket: Record<string, RpcHandler> = {
  Market: ({ marketId }) => ({ market: { ...wireMarket, marketId } }),
}

const failWith =
  (code: string, message: string): RpcHandler =>
  () => {
    throw new RpcError(message, code)
  }

const createChain = (handlers: Record<string, RpcHandler> = {}) => {
  const chain = createStreamingChain({ ...servesMarket, ...handlers })
  const { connections } = chain

  return {
    ...chain,
    count: (method: string) =>
      chain.methods().filter((m) => m === method).length,
    requests: (method: string) =>
      chain.calls.filter((c) => c.method === method).map((c) => c.request),
    connection: (index: number) =>
      vi.waitFor(
        () => {
          expect(connections.length).toBeGreaterThan(index)

          return connections[index]!
        },
        { timeout: 2_000, interval: 1 },
      ),
  }
}

const servesTicks = (...ticks: string[]): Record<string, RpcHandler> => {
  const remaining = [...ticks]

  return {
    Market: () => ({
      market: {
        ...wireMarket,
        minPriceTickSize:
          remaining.length > 1 ? remaining.shift() : remaining[0],
      },
    }),
  }
}

const next = async <T>(subscription: Subscription<T>): Promise<T> => {
  const { done, value } = await subscription[Symbol.asyncIterator]().next()

  if (done) {
    throw new Error('The subscription ended')
  }

  return value as T
}

describe('fetchMarket', () => {
  it('scales prices and leaves ratios and quantities alone', async () => {
    const chain = createChain()

    expect(await fetchMarket(chain.reader, { marketId: MARKET_ID })).toEqual({
      marketId: MARKET_ID,
      ticker: 'INJ/USDT PERP',
      marketStatus: 'active',
      marketType: 'perpetual',
      quoteDenom: 'usdt',
      quoteDecimals: 6,
      oracleBase: 'INJ',
      oracleQuote: 'USDT',
      oracleType: 'pythpro',
      initialMarginRatio: '0.05',
      maintenanceMarginRatio: '0.02',
      makerFeeRate: '-0.0001',
      takerFeeRate: '0.0005',
      minPriceTickSize: '0.01',
      minQuantityTickSize: '0.1',
      minNotional: '1',
      perpetualInfo: {
        hourlyFundingRateCap: '0.000625',
        hourlyInterestRate: '0.00000416666',
        nextFundingAt: 1_700_000_000_000,
        fundingIntervalSeconds: 3_600,
        lastFundingRate: '0.0001',
        cumulativeFunding: '2.5',
      },
    })
  })

  it('describes expiry markets', async () => {
    const chain = createChain({
      Market: () => ({
        market: {
          ...wireMarket,
          isPerpetual: false,
          expiryFuturesMarketInfo: {
            expirationTimestamp: 1_700_000_000n,
            settlementPrice: '25000000',
          },
        },
      }),
    })
    const market = await fetchMarket(chain.reader, { marketId: MARKET_ID })

    expect(market).toMatchObject({
      marketType: 'expiry',
      expiryInfo: {
        expiresAt: 1_700_000_000_000,
        settlementPrice: '25',
      },
    })
    expect(market).not.toHaveProperty('perpetualInfo')
  })

  it.each([
    ['INTERNAL', 'failed to get market: object not found'],
    ['NOT_FOUND', 'market not found'],
  ])('is undefined for an unknown market: %s', async (code, message) => {
    const { reader } = createChain({ Market: failWith(code, message) })

    expect(await fetchMarket(reader, { marketId: MARKET_ID })).toBeUndefined()
  })

  it('throws other errors', async () => {
    const { reader } = createChain({ Market: failWith('INTERNAL', 'broken') })
    const error = await catchError(() =>
      fetchMarket(reader, { marketId: MARKET_ID }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'INTERNAL', message: 'broken' })
  })

  it.each(['NOT_FOUND', 'INTERNAL'])(
    'throws the %s of an HTTP answer',
    async (code) => {
      const httpError = new GrpcTransportError('object not found', {
        code,
        status: 404,
      })
      const { reader } = createChain({
        Market: () => {
          throw httpError
        },
      })
      const error = await catchError(() =>
        fetchMarket(reader, { marketId: MARKET_ID }),
      )

      expect(error).toBeInstanceOf(GrpcTransportError)
      expect(error).toMatchObject({ code, status: 404 })
    },
  )

  it('rejects malformed answers', async () => {
    const { reader } = createChain({
      Market: () => ({ market: { ...wireMarket, minNotional: 'free' } }),
    })

    await expect(fetchMarket(reader, { marketId: MARKET_ID })).rejects.toThrow(
      UnexpectedResponseError,
    )
  })

  it('rejects an invalid id before any request', async () => {
    const { reader, methods } = createChain()

    await expect(fetchMarket(reader, { marketId: '0x1' })).rejects.toThrow(
      ValidationError,
    )
    expect(methods()).toEqual([])
  })
})

describe('fetchMarkets', () => {
  it('lists markets by status and quote denom', async () => {
    const { reader, requests } = createChain({
      Markets: () => ({ markets: [wireMarket] }),
    })
    const markets = await fetchMarkets(reader, {
      marketStatus: 'paused',
      quoteDenom: 'usdt',
    })

    expect(markets.map(({ marketId }) => marketId)).toEqual([MARKET_ID])
    await fetchMarkets(reader)
    expect(requests('Markets')).toEqual([
      MarketsRequest.create({ marketStatus: 'paused', quoteDenom: 'usdt' }),
      MarketsRequest.create({ marketStatus: 'active', quoteDenom: '' }),
    ])
  })

  it('takes several statuses instead of the default one', async () => {
    const { reader, requests } = createChain({ Markets: () => ({}) })

    await fetchMarkets(reader, { marketStatuses: ['paused', 'forcepaused'] })
    await fetchMarkets(reader, {
      marketStatus: 'active',
      marketStatuses: ['paused', 'forcepaused'],
    })
    expect(requests('Markets')).toEqual([
      MarketsRequest.create({ marketStatuses: ['paused', 'forcepaused'] }),
      MarketsRequest.create({ marketStatuses: ['paused', 'forcepaused'] }),
    ])
    await expect(fetchMarkets(reader, { marketStatuses: [] })).rejects.toThrow(
      ValidationError,
    )
    expect(requests('Markets')).toHaveLength(2)
  })
})

describe('fetchOrderbook', () => {
  it('is empty for a market without an orderbook yet', async () => {
    const { reader } = createChain({ OrderbookV2: failWith('NOT_FOUND', 'no') })

    expect(await fetchOrderbook(reader, { marketId: MARKET_ID })).toEqual({
      marketId: MARKET_ID,
      sequence: 0n,
      buys: [],
      sells: [],
    })
  })

  it.each([
    ['Market', 'NOT_FOUND', ValidationError],
    ['OrderbookV2', 'INTERNAL', GrpcTransportError],
  ])('fails when %s fails with %s', async (method, code, expected) => {
    const { reader } = createChain({
      OrderbookV2: failWith('NOT_FOUND', 'no'),
      [method]: failWith(code, 'no'),
    })

    await expect(
      fetchOrderbook(reader, { marketId: MARKET_ID }),
    ).rejects.toThrow(expected)
  })

  it('scales the levels and forwards the depth', async () => {
    const level = { price: '25500000', quantity: '3', timestamp: 5n }
    const { reader, requests } = createChain({
      OrderbookV2: () => ({
        orderbook: { buys: [level], sells: [], sequence: 9n },
      }),
    })

    expect(
      await fetchOrderbook(reader, { marketId: MARKET_ID, depth: 3 }),
    ).toEqual({
      marketId: MARKET_ID,
      sequence: 9n,
      buys: [{ price: '25.5', quantity: '3', timestamp: 5 }],
      sells: [],
    })
    expect(requests('OrderbookV2')).toEqual([{ marketId: MARKET_ID, depth: 3 }])
  })
})

describe('listOrders', () => {
  it.each([
    [undefined, ''],
    [true, 'true'],
    [false, 'false'],
  ])('sends isConditional %s as "%s"', async (isConditional, expected) => {
    const { reader, requests } = createChain({
      Orders: () => ({ orders: [wireOrder] }),
    })
    const { items } = await listOrders(reader, {
      isConditional,
      marketId: MARKET_ID,
      orderType: 'sellPostOnly',
    }).firstPage()

    expect(items).toEqual([order])
    expect(requests('Orders')).toEqual([
      expect.objectContaining({
        isConditional: expected,
        marketIds: [MARKET_ID],
        orderType: 'sell_po',
        limit: 100,
        skip: 0n,
      }),
    ])
  })

  it('keeps the optional fields of an order', async () => {
    const { reader } = createChain({
      Orders: () => ({
        orders: [
          {
            ...wireOrder,
            cid: 'mine',
            txHash: ORDER_HASH,
            isConditional: true,
            orderType: 'stop_buy',
            triggerPrice: '26000000',
            placedOrderHash: ORDER_HASH,
          },
        ],
      }),
    })
    const { items } = await listOrders(reader).firstPage()

    expect(items).toEqual([
      {
        ...order,
        cid: 'mine',
        triggerPrice: '26',
        isConditional: true,
        txHash: ORDER_HASH,
        orderType: 'stopBuy',
        placedOrderHash: ORDER_HASH,
      },
    ])
  })

  it('names a type that it does not know', async () => {
    const { reader } = createChain({
      Orders: () => ({
        orders: [{ ...wireOrder, orderType: 'new', state: 'new' }],
      }),
    })
    const { items } = await listOrders(reader).firstPage()

    expect(items).toMatchObject([
      { orderType: 'unspecified', state: 'unspecified' },
    ])
  })

  it('skips the orders of unknown markets', async () => {
    const { reader } = createChain({
      Orders: () => ({ orders: [wireOrder] }),
      Market: failWith('NOT_FOUND', 'no'),
    })
    const page = await listOrders(reader, { limit: 1 }).firstPage()

    expect(page.items).toEqual([])
    expect(page.nextCursor).toBeDefined()
  })

  it('loads several markets of any status with one request', async () => {
    const orders = [wireOrder, { ...wireOrder, marketId: OTHER_MARKET_ID }]
    const paused = { marketId: OTHER_MARKET_ID, marketStatus: 'forcepaused' }
    const { reader, methods, requests } = createChain({
      Orders: () => ({ orders }),
      Markets: () => ({ markets: [wireMarket, { ...wireMarket, ...paused }] }),
    })
    const { items } = await listOrders(reader).firstPage()

    expect(items).toHaveLength(2)
    expect(methods()).toEqual(['Orders', 'Markets'])
    expect(requests('Markets')).toEqual([
      MarketsRequest.create({
        marketStatuses: [
          'active',
          'paused',
          'expired',
          'suspended',
          'demolished',
          'forcepaused',
        ],
      }),
    ])
  })
})

describe('listPositions', () => {
  it('pages by offset until a page is not full', async () => {
    const all = Array.from({ length: 5 }, (_, index) => ({
      ...wirePosition,
      quantity: String(index + 1),
    }))
    const { reader, requests } = createChain({
      PositionsV2: ({ skip, limit }) => ({
        positions: all.slice(Number(skip), Number(skip) + limit),
      }),
    })
    const quantities: string[][] = []

    for await (const { items } of listPositions(reader, { limit: 2 })) {
      quantities.push(items.map(({ quantity }) => quantity))
    }

    expect(quantities).toEqual([['1', '2'], ['3', '4'], ['5']])
    expect(requests('PositionsV2').map(({ skip }) => skip)).toEqual([
      0n,
      2n,
      4n,
    ])
  })

  it('resumes from a cursor of the same query', async () => {
    const { reader, requests } = createChain({
      PositionsV2: () => ({ positions: [wirePosition] }),
    })
    const query = { limit: 1, subaccountId: SUBACCOUNT_ID }
    const page = await listPositions(reader, query).firstPage()

    expect(page).toMatchObject({ items: [position] })

    const { nextCursor: cursor } = page

    await listPositions(reader, { ...query, cursor }).firstPage()
    expect(requests('PositionsV2')[1]).toMatchObject({ skip: 1n })
    await expect(
      (async () => listPositions(reader, { limit: 2, cursor }).firstPage())(),
    ).rejects.toThrow(ValidationError)
  })
})

describe('listTrades', () => {
  it('scales amounts and takes at most 1000 items', async () => {
    const { reader, requests } = createChain({
      Trades: () => ({ trades: [wireTrade] }),
    })
    const { items } = await listTrades(reader, {
      limit: 1_000,
      marketId: MARKET_ID,
      marketIds: [OTHER_MARKET_ID],
      subaccountId: SUBACCOUNT_ID,
    }).firstPage()

    expect(items).toEqual([
      {
        tradeId: '1_0',
        orderHash: ORDER_HASH,
        marketId: MARKET_ID,
        subaccountId: SUBACCOUNT_ID,
        direction: 'buy',
        executionSide: 'maker',
        executionType: 'limitFill',
        price: '25.5',
        quantity: '2',
        margin: '10.2',
        fee: '0.0255',
        payout: '0',
        isLiquidation: false,
        feeRecipient: SENDER,
        cid: 'mine',
        executedAt: 1_700_000_000_000,
      },
    ])
    expect(requests('Trades')[0]).toMatchObject({
      limit: 1_000,
      marketIds: [MARKET_ID, OTHER_MARKET_ID],
      subaccountIds: [SUBACCOUNT_ID],
    })
    expect(() =>
      listTrades(reader, { marketId: MARKET_ID, limit: 1_001 }),
    ).toThrow(ValidationError)
  })

  it('leaves out an execution side that does not apply', async () => {
    const { reader } = createChain({
      Trades: () => ({
        trades: [{ ...wireTrade, executionSide: 'n/a', pnl: '-1500000' }],
      }),
    })
    const { items } = await listTrades(reader, {
      marketId: MARKET_ID,
    }).firstPage()

    expect(items[0]).toMatchObject({ pnl: '-1.5' })
    expect(items[0]).not.toHaveProperty('executionSide')
  })

  it('needs a filter', () => {
    const { reader } = createChain()

    expect(() => listTrades(reader, {})).toThrow(ValidationError)
  })

  it('takes only a cid', async () => {
    const { reader, requests } = createChain({
      Trades: () => ({ trades: [wireTrade] }),
    })
    const { items } = await listTrades(reader, { cid: 'mine' }).firstPage()

    expect(items).toMatchObject([{ cid: 'mine' }])
    expect(requests('Trades')[0]).toMatchObject({ cid: 'mine', marketIds: [] })
  })
})

describe('listFundingRates', () => {
  it('reads the milliseconds of the server as they are', async () => {
    const { reader } = createChain({
      FundingRates: () => ({
        fundingRates: [
          {
            marketId: MARKET_ID,
            rate: '-0.00010',
            timestamp: 1_700_000_000_123n,
          },
        ],
      }),
    })
    const { items } = await listFundingRates(reader, {
      marketId: MARKET_ID,
    }).firstPage()

    expect(items).toEqual([
      {
        marketId: MARKET_ID,
        rate: '-0.0001',
        timestamp: 1_700_000_000_123,
      },
    ])
  })
})

describe('the market cache', () => {
  it('shares concurrent and later lookups', async () => {
    const { reader, count } = createChain()

    await Promise.all([
      derivativeMarkets.get(reader, MARKET_ID),
      derivativeMarkets.get(reader, MARKET_ID),
    ])
    await derivativeMarkets.get(reader, MARKET_ID)
    expect(count('Market')).toBe(1)
  })

  it('forgets invalidated markets', async () => {
    const { reader, count } = createChain()

    await derivativeMarkets.get(reader, MARKET_ID)
    derivativeMarkets.invalidate(reader, [MARKET_ID])
    await derivativeMarkets.get(reader, MARKET_ID)
    expect(count('Market')).toBe(2)
  })

  it('forgets failed lookups, but not unknown markets', async () => {
    const answers: RpcHandler[] = [
      failWith('PERMISSION_DENIED', 'no'),
      failWith('NOT_FOUND', 'no'),
      () => ({ market: wireMarket }),
    ]
    const { reader, count } = createChain({
      Market: (request) => answers.shift()!(request),
    })

    await expect(derivativeMarkets.get(reader, MARKET_ID)).rejects.toThrow(
      GrpcTransportError,
    )
    await expect(derivativeMarkets.get(reader, MARKET_ID)).rejects.toThrow(
      ValidationError,
    )
    await expect(derivativeMarkets.get(reader, MARKET_ID)).rejects.toThrow(
      ValidationError,
    )
    expect(count('Market')).toBe(2)
    derivativeMarkets.invalidate(reader, [MARKET_ID])
    expect(await derivativeMarkets.get(reader, MARKET_ID)).toMatchObject({
      marketId: MARKET_ID,
    })
  })

  it('aborts one caller without failing the others', async () => {
    const { reader, count } = createChain()
    const controller = new AbortController()
    const aborted = derivativeMarkets.get(reader, MARKET_ID, {
      signal: controller.signal,
    })
    const other = derivativeMarkets.get(reader, MARKET_ID)

    controller.abort()
    await expect(aborted).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(await other).toMatchObject({ marketId: MARKET_ID })
    expect(count('Market')).toBe(1)
  })
})

describe('preparePlaceLimitOrder', () => {
  const prepare = async (
    request: object,
    chain = createChain(),
  ): Promise<any> => {
    const msg = await preparePlaceLimitOrder(chain.connect(), {
      ...limitOrder,
      ...request,
    } as LimitOrderInput)

    return MsgCreateDerivativeLimitOrder.fromBinary(msg.value)
  }

  it('rounds to the ticks and defaults to the subaccount 0', async () => {
    const human = (value: string) =>
      (BigInt(Math.round(Number(value) * 100)) * 10n ** 16n).toString()

    expect(await prepare({ cid: 'mine' })).toMatchObject({
      sender: SENDER,
      order: {
        marketId: MARKET_ID,
        orderType: OrderType.buy,
        margin: human('60'),
        triggerPrice: '0',
        orderInfo: {
          cid: 'mine',
          price: human('25.55'),
          quantity: human('10'),
          subaccountId: SUBACCOUNT_ID,
        },
      },
    })
  })

  it('needs no signer with a sender', async () => {
    const { reader } = createChain()

    await expect(
      preparePlaceLimitOrder(reader, limitOrder),
    ).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: 'sender' })],
    })

    const msg = await preparePlaceLimitOrder(reader, {
      ...limitOrder,
      sender: STRANGER,
    })
    const { order: sent } = MsgCreateDerivativeLimitOrder.fromBinary(msg.value)

    expect(sent?.orderInfo?.subaccountId).toBe(getSubaccountId(STRANGER))
  })

  it.each([
    ['buy', undefined, '25550000000000000000'],
    ['takeBuy', '26', '25550000000000000000'],
    ['sell', undefined, '25560000000000000000'],
    ['stopSell', '26', '25560000000000000000'],
    ['sellPostOnly', undefined, '25560000000000000000'],
  ])(
    'keeps the limit price of a %s',
    async (orderType, triggerPrice, price) => {
      const { order: sent } = await prepare({ orderType, triggerPrice })

      expect(sent.orderInfo).toMatchObject({
        price,
        quantity: '10000000000000000000',
      })
    },
  )

  it('sends the expiration block', async () => {
    const { order: sent } = await prepare({ expirationBlock: 2n ** 63n - 1n })

    expect(sent.expirationBlock).toBe(2n ** 63n - 1n)
  })

  it('computes the margin from what is left after rounding', async () => {
    const { order: sent } = await prepare({ margin: undefined, leverage: '5' })

    expect(sent.margin).toBe('51100000000000000000')
  })

  it('sends no margin for reduce-only orders', async () => {
    const request = { margin: undefined, reduceOnly: true }

    expect((await prepare(request)).order.margin).toBe('0')
    expect((await prepare({ ...request, margin: '0' })).order.margin).toBe('0')
  })

  it.each([
    ['nothing', {}],
    ['a zero margin', { margin: '0' }],
    ['zero leverage', { leverage: '0' }],
    ['a margin and leverage', { margin: '1', leverage: '5' }],
    ['a margin when reduce-only', { margin: '1', reduceOnly: true }],
    ['leverage when reduce-only', { leverage: '5', reduceOnly: true }],
    ['a malformed margin', { margin: 'all' }],
  ])('rejects %s before any request', async (_name, margin) => {
    const chain = createChain()

    await expect(
      prepare({ margin: undefined, ...margin }, chain),
    ).rejects.toThrow(ValidationError)
    expect(chain.methods()).toEqual([])
  })

  it.each(['stopBuy', 'stopSell', 'takeBuy', 'takeSell'] as const)(
    'needs a trigger price for %s',
    async (orderType) => {
      const chain = createChain()

      for (const triggerPrice of [undefined, '0']) {
        const error = await catchError(() =>
          prepare({ orderType, triggerPrice }, chain),
        )

        expect(error).toBeInstanceOf(ValidationError)
        expect(error).toMatchObject({
          issues: [expect.objectContaining({ path: 'triggerPrice' })],
        })
      }

      expect(chain.methods()).toEqual([])

      const { order: sent } = await prepare({ orderType, triggerPrice: '26' })

      expect(sent).toMatchObject({
        orderType: OrderType[orderType],
        triggerPrice: '26000000000000000000',
      })
    },
  )

  it.each([
    ['a trigger price', { triggerPrice: '26' }],
    ['an atomic order', { orderType: 'buyAtomic' }],
    ['a negative trigger price', { orderType: 'stopBuy', triggerPrice: '-1' }],
    ['a zero price', { price: '0' }],
    ['a negative quantity', { quantity: '-1' }],
    ['a long cid', { cid: 'x'.repeat(37) }],
    ['a long cid in bytes', { cid: 'é'.repeat(19) }],
    ['a malformed fee recipient', { feeRecipient: 'inj1nope' }],
    ['a malformed subaccount', { subaccountId: '0x1' }],
    ['a foreign subaccount', { subaccountId: getSubaccountId(STRANGER) }],
    ['a malformed market', { market: { minPriceTickSize: '0.5' } }],
    ['an expiration block of 0', { expirationBlock: 0n }],
    ['an expiration block over int64', { expirationBlock: 2n ** 63n }],
    [
      'too many decimals without rounding',
      { skipRounding: true, price: `0.${'1'.repeat(19)}` },
    ],
  ])('rejects %s before any request', async (_name, request) => {
    const chain = createChain()

    await expect(prepare(request, chain)).rejects.toThrow(ValidationError)
    expect(chain.methods()).toEqual([])
  })

  it('sends values as they are without rounding or a lookup', async () => {
    const chain = createChain()
    const { order: sent } = await prepare(
      { skipRounding: true, feeRecipient: '' },
      chain,
    )

    expect(sent.orderInfo).toMatchObject({
      price: '25557000000000000000',
      quantity: '10090000000000000000',
    })
    expect(chain.methods()).toEqual([])
  })

  it('rounds to the ticks of a given market, without a lookup', async () => {
    const chain = createChain()
    const market = {
      minPriceTickSize: '0.5',
      minQuantityTickSize: '1',
    }
    const { order: sent } = await prepare({ market }, chain)

    expect(sent.orderInfo).toMatchObject({
      price: '25500000000000000000',
      quantity: '10000000000000000000',
    })
    await expect(
      prepare({ market, strictTick: true }, chain),
    ).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: 'price' })],
    })
    expect(chain.methods()).toEqual([])
  })

  it('refreshes the market once when a strict price is off tick', async () => {
    const chain = createChain(servesTicks('10000', '1000'))
    const request = { strictTick: true, quantity: '10' }

    expect((await prepare(request, chain)).order.orderInfo.price).toBe(
      '25557000000000000000',
    )
    expect(chain.count('Market')).toBe(2)
  })

  it('refreshes the market once when an order rounds to zero', async () => {
    const chain = createChain(servesTicks('100000000', '10000'))

    expect((await prepare({}, chain)).order.orderInfo.price).toBe(
      '25550000000000000000',
    )
    expect(chain.count('Market')).toBe(2)
  })

  it('gives up when the refreshed market disagrees too', async () => {
    const chain = createChain()
    const error = await catchError(() => prepare({ strictTick: true }, chain))

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      issues: [expect.objectContaining({ path: 'price' })],
    })
    expect(chain.count('Market')).toBe(2)
  })

  it('looks an unknown market up only once', async () => {
    const chain = createChain({ Market: failWith('NOT_FOUND', 'no') })

    await expect(prepare({}, chain)).rejects.toMatchObject({
      name: 'ValidationError',
      issues: [expect.objectContaining({ path: 'marketId' })],
    })
    expect(chain.count('Market')).toBe(1)
  })
})

describe('preparePlaceMarketOrder', () => {
  it('takes atomic orders but no post-only ones', async () => {
    const { connect } = createChain()
    const msg = await preparePlaceMarketOrder(connect(), {
      ...limitOrder,
      margin: '60',
      reduceOnly: false,
      leverage: undefined,
      orderType: 'sellAtomic',
    } as never)

    expect(
      MsgCreateDerivativeMarketOrder.fromBinary(msg.value).order,
    ).toMatchObject({ orderType: OrderType.sellAtomic })
    await expect(
      preparePlaceMarketOrder(connect(), {
        ...limitOrder,
        orderType: 'buyPostOnly',
      } as never),
    ).rejects.toThrow(ValidationError)
  })
})

describe.each<[string, PlaceOrder, PlaceOrderMessage]>([
  ['placeLimitOrder', placeLimitOrder, MsgCreateDerivativeLimitOrder],
  ['placeMarketOrder', placeMarketOrder, MsgCreateDerivativeMarketOrder],
])('%s', (_name, place, type) => {
  const request = { ...limitOrder, orderType: 'buy' } as never
  const estimated = { timeoutHeight: FIXED_TX.timeoutHeight }

  it('sends the order', async () => {
    const { connect, accepted } = createChain()
    const { txHash } = await place(connect(), request, FIXED_TX)
    const [message] = accepted[0]!.body.messages

    expect(txHash).toBe(accepted[0]!.hash)
    expect(message!.typeUrl).toBe(`/${type.typeName}`)
  })

  it('refreshes the market and retries once in simulation', async () => {
    let simulations = 0
    const chain = createChain({
      ...servesTicks('10000', '100000'),
      Simulate: () => {
        simulations++

        if (simulations === 1) {
          throw new RpcError(TICK_MISMATCH, 'UNKNOWN')
        }

        return { gasInfo: { gasUsed: 100_000n, gasWanted: 1n } }
      },
    })

    await place(chain.connect(), request, estimated)

    const { order: sent } = type.fromBinary(
      chain.accepted[0]!.body.messages[0]!.value,
    )

    expect(sent?.orderInfo?.price).toBe('25500000000000000000')
    expect(simulations).toBe(2)
    expect(chain.count('Market')).toBe(2)
    expect(chain.accepted).toHaveLength(1)
  })

  it('retries at most once', async () => {
    const chain = createChain({ Simulate: failWith('UNKNOWN', TICK_MISMATCH) })

    await expect(place(chain.connect(), request, estimated)).rejects.toThrow(
      TICK_MISMATCH,
    )
    expect(chain.count('Simulate')).toBe(2)
    expect(chain.count('Market')).toBe(2)
    expect(chain.accepted).toEqual([])
  })

  it.each([
    ['another failure', {}, 'insufficient margin'],
    ['an order without rounding', { skipRounding: true }, TICK_MISMATCH],
    [
      'a given market',
      {
        market: {
          minPriceTickSize: '0.01',
          minQuantityTickSize: '0.1',
        },
      },
      TICK_MISMATCH,
    ],
  ])('does not retry %s', async (_case, extra, message) => {
    const chain = createChain({ Simulate: failWith('UNKNOWN', message) })

    await expect(
      place(chain.connect(), { ...limitOrder, ...extra } as never, estimated),
    ).rejects.toThrow(message)
    expect(chain.count('Simulate')).toBe(1)
  })

  it('forgets the market but never retries after the broadcast', async () => {
    const BroadcastTx = vi.fn(() => ({
      txResponse: {
        code: 16,
        codespace: 'exchange',
        rawLog: TICK_MISMATCH,
        txhash: 'A'.repeat(64),
      },
    }))
    const chain = createChain({ BroadcastTx })
    const error = await catchError(() =>
      place(chain.connect(), request, FIXED_TX),
    )

    expect(error).toBeInstanceOf(ChainError)
    expect(BroadcastTx).toHaveBeenCalledTimes(1)
    expect(chain.count('Market')).toBe(1)

    await derivativeMarkets.get(chain.reader, MARKET_ID)
    expect(chain.count('Market')).toBe(2)
  })

  it('never retries when the broadcast fails with a gRPC error', async () => {
    const BroadcastTx = vi.fn(failWith('INVALID_ARGUMENT', TICK_MISMATCH))
    const chain = createChain({ BroadcastTx })
    const stages: string[] = []

    await catchError(() =>
      place(chain.connect(), request, {
        ...FIXED_TX,
        onStatus: ({ stage }) => stages.push(stage),
      }),
    )

    expect(BroadcastTx).toHaveBeenCalledTimes(1)
    expect(chain.count('Market')).toBe(1)
    expect(stages[0]).toBe('signing')
  })

  it('rejects a sender and invalid options before any request', async () => {
    const chain = createChain()

    await expect(
      place(chain.connect(), { ...limitOrder, sender: SENDER } as never),
    ).rejects.toThrow(ValidationError)
    await expect(
      place(chain.connect(), request, { gas: { limit: 0n } }),
    ).rejects.toThrow(ValidationError)
    expect(chain.methods()).toEqual([])
  })
})

describe('cancelOrder', () => {
  it('cancels by hash or cid, for any type of order', async () => {
    const { connect, accepted } = createChain()

    await cancelOrder(
      connect(),
      { marketId: MARKET_ID, orderHash: ORDER_HASH },
      FIXED_TX,
    )
    await cancelOrder(connect(), { marketId: MARKET_ID, cid: 'a' }, FIXED_TX)

    expect(
      accepted.map(({ body }) =>
        MsgCancelDerivativeOrder.fromBinary(body.messages[0]!.value),
      ),
    ).toMatchObject([
      {
        cid: '',
        orderMask: 1,
        sender: SENDER,
        orderHash: ORDER_HASH,
        subaccountId: SUBACCOUNT_ID,
      },
      { cid: 'a', orderMask: 1, orderHash: '' },
    ])
  })

  it.each([
    ['neither', {}],
    ['an empty cid', { cid: '' }],
    ['a malformed hash', { orderHash: '0x1' }],
    [
      'a foreign subaccount',
      { cid: 'a', subaccountId: getSubaccountId(STRANGER) },
    ],
  ])('rejects %s', async (_name, request) => {
    const { connect } = createChain()

    await expect(
      prepareCancelOrder(connect(), { marketId: MARKET_ID, ...request }),
    ).rejects.toThrow(ValidationError)
  })
})

const FIRST = getSubaccountId(SENDER, 1)
const SECOND = getSubaccountId(SENDER, 2)

describe.each([
  {
    name: 'increaseMargin',
    change: increaseMargin as ChangeMargin,
    type: MsgIncreasePositionMargin,
    otherKey: 'sourceSubaccountId',
    cases: [
      [{}, SUBACCOUNT_ID, SUBACCOUNT_ID],
      [{ subaccountId: FIRST }, FIRST, FIRST],
      [{ sourceSubaccountId: FIRST }, FIRST, SUBACCOUNT_ID],
      [{ subaccountId: FIRST, sourceSubaccountId: SECOND }, SECOND, FIRST],
    ],
  },
  {
    name: 'decreaseMargin',
    change: decreaseMargin as ChangeMargin,
    type: MsgDecreasePositionMargin,
    otherKey: 'destinationSubaccountId',
    cases: [
      [{}, SUBACCOUNT_ID, SUBACCOUNT_ID],
      [{ subaccountId: FIRST }, FIRST, FIRST],
      [{ destinationSubaccountId: FIRST }, SUBACCOUNT_ID, FIRST],
      [{ subaccountId: FIRST, destinationSubaccountId: SECOND }, FIRST, SECOND],
    ],
  },
] as const)('$name', ({ type, cases, change, otherKey }) => {
  it.each(cases)(
    'sends %o from %s to %s',
    async (subaccounts, sourceSubaccountId, destinationSubaccountId) => {
      const { connect, accepted } = createChain()

      await change(
        connect(),
        { amount: '1.5', marketId: MARKET_ID, ...subaccounts },
        FIXED_TX,
      )

      const [message] = accepted[0]!.body.messages

      expect(message!.typeUrl).toBe(`/${type.typeName}`)
      expect(type.fromBinary(message!.value)).toEqual({
        sender: SENDER,
        sourceSubaccountId,
        marketId: MARKET_ID,
        destinationSubaccountId,
        amount: '1500000000000000000',
      })
    },
  )

  it.each([
    ['amount', { amount: '0' }],
    ['subaccountId', { subaccountId: getSubaccountId(STRANGER) }],
    [otherKey, { [otherKey]: getSubaccountId(STRANGER) }],
  ])('rejects an invalid %s', async (path, request) => {
    const { connect, methods } = createChain()

    await expect(
      change(connect(), { amount: '1', marketId: MARKET_ID, ...request }),
    ).rejects.toMatchObject({
      name: 'ValidationError',
      issues: [expect.objectContaining({ path })],
    })
    expect(methods()).toEqual([])
  })
})

describe('batchUpdateOrders', () => {
  const decode = ({ accepted }: ReturnType<typeof createChain>) =>
    MsgBatchUpdateOrders.fromBinary(accepted[0]!.body.messages[0]!.value)

  it('cancels and creates orders in one message', async () => {
    const chain = createChain()

    await batchUpdateOrders(
      chain.connect(),
      {
        cancelAllMarketIds: [OTHER_MARKET_ID],
        cancelOrders: [{ marketId: MARKET_ID, cid: 'old' }],
        createLimitOrders: [limitOrder],
        createMarketOrders: [
          {
            marketId: MARKET_ID,
            orderType: 'sell',
            price: '24',
            quantity: '1',
            reduceOnly: true,
          },
        ],
      },
      FIXED_TX,
    )

    expect(decode(chain)).toMatchObject({
      sender: SENDER,
      subaccountId: SUBACCOUNT_ID,
      derivativeMarketIdsToCancelAll: [OTHER_MARKET_ID],
      derivativeOrdersToCancel: [
        { cid: 'old', orderMask: 1, subaccountId: SUBACCOUNT_ID },
      ],
      derivativeOrdersToCreate: [
        { orderInfo: { price: '25550000000000000000' } },
      ],
      derivativeMarketOrdersToCreate: [
        { margin: '0', orderType: OrderType.sell },
      ],
    })
    expect(chain.count('Market')).toBe(1)
  })

  it('cancels all orders of a market once', async () => {
    const chain = createChain()

    await batchUpdateOrders(
      chain.connect(),
      { cancelAllMarketIds: [MARKET_ID, OTHER_MARKET_ID, MARKET_ID] },
      FIXED_TX,
    )

    expect(decode(chain).derivativeMarketIdsToCancelAll).toEqual([
      MARKET_ID,
      OTHER_MARKET_ID,
    ])
  })

  it('only sends the subaccount to cancel everything', async () => {
    const chain = createChain()
    const subaccountId = getSubaccountId(SENDER, 1)

    await batchUpdateOrders(
      chain.connect(),
      { subaccountId, createLimitOrders: [limitOrder] },
      FIXED_TX,
    )

    expect(decode(chain)).toMatchObject({
      subaccountId: '',
      derivativeOrdersToCreate: [{ orderInfo: { subaccountId } }],
    })
  })

  it.each([
    ['', {}],
    [
      'cancelOrders',
      {
        cancelAllMarketIds: [MARKET_ID],
        cancelOrders: [{ marketId: MARKET_ID, cid: 'a' }],
      },
    ],
    [
      'createLimitOrders.0.orderType',
      { createLimitOrders: [{ ...limitOrder, orderType: 'buyAtomic' }] },
    ],
    [
      'createMarketOrders.0.orderType',
      { createMarketOrders: [{ ...limitOrder, orderType: 'sellPostOnly' }] },
    ],
    ['subaccountId', { subaccountId: getSubaccountId(STRANGER) }],
    [
      'createLimitOrders.1.price',
      {
        createLimitOrders: [
          limitOrder,
          { ...limitOrder, strictTick: true, price: `0.${'1'.repeat(19)}` },
        ],
      },
    ],
    [
      'createLimitOrders.1.subaccountId',
      {
        createLimitOrders: [
          limitOrder,
          { ...limitOrder, subaccountId: getSubaccountId(STRANGER) },
        ],
      },
    ],
  ])('rejects an invalid batch: %s', async (path, request) => {
    const { connect, methods } = createChain()
    const error = await catchError(() =>
      prepareBatchUpdateOrders(connect(), {
        ...(path === 'subaccountId' && { createLimitOrders: [limitOrder] }),
        ...request,
      } as never),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      issues: [expect.objectContaining({ path })],
    })
    expect(methods()).toEqual([])
  })

  it('refreshes the markets and retries once in simulation', async () => {
    let simulations = 0
    const chain = createChain({
      ...servesTicks('10000', '100000'),
      Simulate: () => {
        simulations++

        if (simulations === 1) {
          throw new RpcError(TICK_MISMATCH, 'UNKNOWN')
        }

        return { gasInfo: { gasUsed: 100_000n, gasWanted: 1n } }
      },
    })

    await batchUpdateOrders(
      chain.connect(),
      { createLimitOrders: [limitOrder] },
      { timeoutHeight: FIXED_TX.timeoutHeight },
    )

    expect(decode(chain).derivativeOrdersToCreate).toMatchObject([
      { orderInfo: { price: '25500000000000000000' } },
    ])
    expect(chain.count('Market')).toBe(2)
  })
})

describe('subscribeOrderbook', () => {
  const level = (price: string, quantity: string, isActive = true) => ({
    price,
    quantity,
    isActive,
    timestamp: 1n,
  })
  const snapshot = (sequence: bigint) => ({
    orderbook: {
      sequence,
      buys: [level('24000000', '1'), level('25000000', '2')],
      sells: [level('27000000', '1'), level('26000000', '2')],
    },
  })
  const update = (sequence: bigint, changes: object = {}) => ({
    orderbookLevelUpdates: { sequence, buys: [], sells: [], ...changes },
  })
  const prices = (levels: readonly { readonly price: string }[]) =>
    levels.map(({ price }) => price)

  it('buffers updates while the snapshot loads and applies them', async () => {
    const loaded = Promise.withResolvers<object>()
    const chain = createChain({ OrderbookV2: () => loaded.promise })
    const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })
    const first = next(books)
    const { send, request } = await chain.connection(0)

    expect(request).toEqual({ marketIds: [MARKET_ID] })
    send(update(4n, { buys: [level('1000000', '9')] }))
    send(update(5n, { buys: [level('2000000', '9')] }))
    send(
      update(6n, {
        buys: [level('25000000', '0', false), level('24500000', '3')],
        sells: [level('26000000', '7')],
      }),
    )
    await vi.waitFor(() => expect(chain.count('OrderbookV2')).toBe(1))
    loaded.resolve(snapshot(5n))

    const book = await first

    expect(book).toMatchObject({ marketId: MARKET_ID, sequence: 5n })
    expect(prices(book.buys)).toEqual(['25', '24'])
    expect(prices(book.sells)).toEqual(['26', '27'])

    const updated = await next(books)

    expect(updated.sequence).toBe(6n)
    expect(prices(updated.buys)).toEqual(['24.5', '24'])
    expect(updated.sells[0]).toEqual({
      price: '26',
      quantity: '7',
      timestamp: 1,
    })
    expect(chain.methods()).toEqual([
      'Market',
      'StreamOrderbookUpdate',
      'OrderbookV2',
    ])
    await books.close()
  })

  it('starts empty for a market without an orderbook yet', async () => {
    const chain = createChain({ OrderbookV2: failWith('NOT_FOUND', 'no') })
    const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

    expect(await next(books)).toEqual({
      marketId: MARKET_ID,
      sequence: 0n,
      buys: [],
      sells: [],
    })
    chain.connections[0]!.send(update(1n, { buys: [level('25000000', '2')] }))
    expect(await next(books)).toMatchObject({
      sequence: 1n,
      sells: [],
      buys: [{ price: '25', quantity: '2' }],
    })
    expect(chain.count('OrderbookV2')).toBe(1)
    await books.close()
  })

  it('limits the depth but tracks every level', async () => {
    const chain = createChain({ OrderbookV2: () => snapshot(1n) })
    const books = subscribeOrderbook(chain.reader, {
      marketId: MARKET_ID,
      depth: 1,
    })

    expect(prices((await next(books)).buys)).toEqual(['25'])
    chain.connections[0]!.send(
      update(2n, { buys: [level('25000000', '0', false)] }),
    )
    expect(prices((await next(books)).buys)).toEqual(['24'])
    expect(chain.requests('OrderbookV2')).toEqual([
      { marketId: MARKET_ID, depth: 0 },
    ])
    await books.close()
  })

  it('loads the orderbook again after a gap', async () => {
    const sequences = [1n, 9n]
    const chain = createChain({
      OrderbookV2: () => snapshot(sequences.shift()!),
    })
    const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

    expect((await next(books)).sequence).toBe(1n)

    const { send } = chain.connections[0]!

    send(update(3n))
    send(update(10n, { sells: [level('25500000', '1')] }))
    expect((await next(books)).sequence).toBe(9n)

    const updated = await next(books)

    expect(updated.sequence).toBe(10n)
    expect(prices(updated.sells)).toEqual(['25.5', '26', '27'])
    expect(chain.count('OrderbookV2')).toBe(2)
    expect(chain.connections).toHaveLength(1)
    await books.close()
  })

  it('waits for a snapshot that has caught up with the gap', async () => {
    const sequences = [1n, 1n, 5n]
    const chain = createChain({
      OrderbookV2: () => snapshot(sequences.shift()!),
    })
    const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

    await next(books)
    chain.connections[0]!.send(update(5n))
    expect((await next(books)).sequence).toBe(5n)
    expect(chain.count('OrderbookV2')).toBe(3)
    await books.close()
  })

  it('loads the orderbook again after a reconnect', async () => {
    const sequences = [100n, 3n]
    const onReconnect = vi.fn()
    const chain = createChain({
      OrderbookV2: () => snapshot(sequences.shift()!),
    })
    const books = subscribeOrderbook(
      chain.reader,
      { marketId: MARKET_ID },
      { onReconnect },
    )

    await next(books)
    chain.connections[0]!.end()
    expect((await next(books)).sequence).toBe(3n)
    chain.connections[1]!.send(update(4n))
    expect((await next(books)).sequence).toBe(4n)
    expect(onReconnect.mock.calls).toEqual([[1]])
    expect(chain.methods().slice(-2)).toEqual([
      'StreamOrderbookUpdate',
      'OrderbookV2',
    ])
    await books.close()
  })

  it('notices an update from before the stream started', async () => {
    vi.useFakeTimers()

    try {
      const sequences = [1n, 2n]
      const chain = createChain({
        OrderbookV2: () => snapshot(sequences.shift()!),
      })
      const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

      expect((await next(books)).sequence).toBe(1n)

      const checked = next(books)

      await vi.advanceTimersByTimeAsync(2_000)
      expect((await checked).sequence).toBe(2n)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(chain.count('OrderbookV2')).toBe(2)
      await books.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not check the snapshot once an update follows it', async () => {
    vi.useFakeTimers()

    try {
      const chain = createChain({ OrderbookV2: () => snapshot(1n) })
      const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

      await next(books)
      chain.connections[0]!.send(update(2n))
      expect((await next(books)).sequence).toBe(2n)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(chain.count('OrderbookV2')).toBe(1)
      await books.close()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails when the server refuses', async () => {
    const chain = createChain({ OrderbookV2: () => snapshot(1n) })
    const books = subscribeOrderbook(chain.reader, { marketId: MARKET_ID })

    await next(books)
    chain.connections[0]!.fail('PERMISSION_DENIED')
    await expect(next(books)).rejects.toThrow(StreamError)
  })

  it('fails when the market is unknown', async () => {
    const { reader, connections } = createChain({
      Market: failWith('NOT_FOUND', 'no'),
    })

    await expect(
      next(subscribeOrderbook(reader, { marketId: MARKET_ID })),
    ).rejects.toThrow(ValidationError)
    expect(connections).toEqual([])
    expect(() => subscribeOrderbook(reader, { marketId: '0x1' })).toThrow(
      ValidationError,
    )
  })
})

describe('subscribePositions', () => {
  it('scales positions and empties closed ones', async () => {
    const chain = createChain()
    const positions = subscribePositions(chain.reader, {
      accountAddress: SENDER,
      marketIds: [MARKET_ID],
    })
    const first = next(positions)
    const { send, request } = await chain.connection(0)

    send({ operationType: 'update', position: wirePosition })
    send({ operationType: 'heartbeat' })
    send({ operationType: 'delete', position: wirePosition })

    expect(await first).toEqual(position)
    expect(await next(positions)).toEqual({ ...position, quantity: '0' })
    expect(request).toEqual(
      StreamPositionsV2Request.create({
        subaccountId: '',
        marketIds: [MARKET_ID],
        accountAddress: SENDER,
      }),
    )
    expect(chain.count('Market')).toBe(1)
    await positions.close()
  })

  it('checks the subaccount and the market itself', async () => {
    const chain = createChain()
    const positions = subscribePositions(chain.reader, {
      marketIds: [MARKET_ID],
      subaccountId: SUBACCOUNT_ID,
    })
    const first = next(positions)
    const { send } = await chain.connection(0)

    send({
      operationType: 'update',
      position: { ...wirePosition, subaccountId: getSubaccountId(STRANGER) },
    })
    send({
      operationType: 'update',
      position: { ...wirePosition, marketId: OTHER_MARKET_ID },
    })
    send({ operationType: 'update', position: wirePosition })

    expect(await first).toEqual(position)
    await positions.close()
  })
})

describe('subscribeOrders', () => {
  it('lets the server filter by one market', async () => {
    const chain = createChain()
    const orders = subscribeOrders(chain.reader, {
      orderSide: 'buy',
      marketIds: [MARKET_ID],
      subaccountId: SUBACCOUNT_ID,
    })
    const first = next(orders)
    const { send, request } = await chain.connection(0)

    send({ order: wireOrder })
    expect(await first).toEqual(order)
    expect(request).toEqual(
      StreamOrdersRequest.create({
        orderSide: 'buy',
        marketId: MARKET_ID,
        subaccountId: SUBACCOUNT_ID,
      }),
    )
    await orders.close()
  })

  it('checks the subaccount itself', async () => {
    const chain = createChain()
    const orders = subscribeOrders(chain.reader, {
      subaccountId: SUBACCOUNT_ID,
    })
    const first = next(orders)
    const { send } = await chain.connection(0)

    send({ order: { ...wireOrder, subaccountId: getSubaccountId(STRANGER) } })
    send({ order: wireOrder })

    expect(await first).toEqual(order)
    await orders.close()
  })

  it('filters by several markets itself', async () => {
    const chain = createChain()
    const orders = subscribeOrders(chain.reader, {
      marketIds: [MARKET_ID, OTHER_MARKET_ID],
    })
    const first = next(orders)
    const { send, request } = await chain.connection(0)

    send({ order: { ...wireOrder, marketId: `0x${'d4'.repeat(32)}` } })
    send({ order: { ...wireOrder, marketId: OTHER_MARKET_ID } })
    expect(await first).toMatchObject({ marketId: OTHER_MARKET_ID })
    expect(request).toMatchObject({ marketId: '' })
    await orders.close()
  })

  it('looks an unknown market up once for all of its orders', async () => {
    const chain = createChain({
      Market: ({ marketId }) =>
        marketId === MARKET_ID ? { market: wireMarket } : {},
    })
    const orders = subscribeOrders(chain.reader)
    const first = next(orders)
    const { send } = await chain.connection(0)
    const unknown = { order: { ...wireOrder, marketId: OTHER_MARKET_ID } }

    send(unknown, unknown, unknown, { order: wireOrder })

    expect(await first).toEqual(order)
    expect(chain.requests('Market')).toEqual([
      { marketId: OTHER_MARKET_ID },
      { marketId: MARKET_ID },
    ])
    await orders.close()
  })

  it('rejects an invalid filter when called', () => {
    const { reader } = createChain()

    expect(() => subscribeOrders(reader, { marketIds: [] })).toThrow(
      ValidationError,
    )
  })
})

describe('derivatives', () => {
  const reads = [
    'fetchMarket',
    'fetchMarkets',
    'fetchOrderbook',
    'listFundingRates',
    'listOrders',
    'listPositions',
    'listTrades',
    'prepareBatchUpdateOrders',
    'prepareCancelOrder',
    'prepareDecreaseMargin',
    'prepareIncreaseMargin',
    'preparePlaceLimitOrder',
    'preparePlaceMarketOrder',
    'subscribeOrderbook',
    'subscribeOrders',
    'subscribePositions',
  ]
  const writes = [
    'batchUpdateOrders',
    'cancelOrder',
    'decreaseMargin',
    'increaseMargin',
    'placeLimitOrder',
    'placeMarketOrder',
  ]

  it('only adds the writes with a signer', () => {
    const { reader, connect } = createChain()

    expect(
      Object.keys(derivatives()(reader as never).derivatives).sort(),
    ).toEqual(reads)
    expect(
      Object.keys(derivatives()(connect() as never).derivatives).sort(),
    ).toEqual([...reads, ...writes].sort())
  })

  it('binds the actions to the client', async () => {
    const { connect, accepted } = createChain()
    const scope = derivatives()(connect() as never) as any

    await scope.derivatives.placeLimitOrder(limitOrder, FIXED_TX)
    expect(accepted).toHaveLength(1)
  })
})
