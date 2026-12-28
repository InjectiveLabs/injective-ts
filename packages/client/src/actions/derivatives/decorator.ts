import { listOrders } from './listOrders.js'
import { listTrades } from './listTrades.js'
import { fetchMarket } from './fetchMarket.js'
import { cancelOrder } from './cancelOrder.js'
import { isSigningContext } from '../context.js'
import { fetchMarkets } from './fetchMarkets.js'
import { listPositions } from './listPositions.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { increaseMargin } from './increaseMargin.js'
import { decreaseMargin } from './decreaseMargin.js'
import { subscribeOrders } from './subscribeOrders.js'
import { placeLimitOrder } from './placeLimitOrder.js'
import { listFundingRates } from './listFundingRates.js'
import { placeMarketOrder } from './placeMarketOrder.js'
import { batchUpdateOrders } from './batchUpdateOrders.js'
import { subscribeOrderbook } from './subscribeOrderbook.js'
import { subscribePositions } from './subscribePositions.js'
import { prepareCancelOrder } from './prepareCancelOrder.js'
import { prepareIncreaseMargin } from './prepareIncreaseMargin.js'
import { prepareDecreaseMargin } from './prepareDecreaseMargin.js'
import { preparePlaceLimitOrder } from './preparePlaceLimitOrder.js'
import { preparePlaceMarketOrder } from './preparePlaceMarketOrder.js'
import { prepareBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import type { ListPositionsRequest } from './listPositions.js'
import type { ListDerivativeOrdersRequest } from './listOrders.js'
import type { ListDerivativeTradesRequest } from './listTrades.js'
import type { FetchDerivativeMarketRequest } from './fetchMarket.js'
import type { ListFundingRatesRequest } from './listFundingRates.js'
import type { FetchDerivativeMarketsRequest } from './fetchMarkets.js'
import type { SubscribePositionsRequest } from './subscribePositions.js'
import type { FetchDerivativeOrderbookRequest } from './fetchOrderbook.js'
import type { SubscribeDerivativeOrdersRequest } from './subscribeOrders.js'
import type { SubscribeDerivativeOrderbookRequest } from './subscribeOrderbook.js'
import type {
  IncreaseMarginRequest,
  PrepareIncreaseMarginRequest,
} from './prepareIncreaseMargin.js'
import type {
  DecreaseMarginRequest,
  PrepareDecreaseMarginRequest,
} from './prepareDecreaseMargin.js'
import type {
  CancelDerivativeOrderRequest,
  PrepareCancelDerivativeOrderRequest,
} from './prepareCancelOrder.js'
import type {
  PlaceDerivativeLimitOrderRequest,
  PreparePlaceDerivativeLimitOrderRequest,
} from './preparePlaceLimitOrder.js'
import type {
  PlaceDerivativeMarketOrderRequest,
  PreparePlaceDerivativeMarketOrderRequest,
} from './preparePlaceMarketOrder.js'
import type {
  BatchUpdateDerivativeOrdersRequest,
  PrepareBatchUpdateDerivativeOrdersRequest,
} from './prepareBatchUpdateOrders.js'
import type {
  FundingRate,
  DerivativeOrder,
  DerivativeTrade,
  DerivativeMarket,
  DerivativePosition,
  DerivativeOrderbook,
} from './types.js'
import type {
  Paginated,
  TxReceipt,
  EncodedMsg,
  Subscription,
  ClientContext,
  RequestOptions,
  ClientDecorator,
  BroadcastHandle,
  SubscribeOptions,
  ExecuteTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type DerivativesReadActions = {
  /**
   * Fetches a perpetual or expiry market, or `undefined` when there is none
   * with this id, or when the decimals of its quote token are not known.
   * Prices, tick sizes and the minimum notional are human-readable.
   *
   * @example
   * ```ts
   * const market = await client.derivatives.fetchMarket({ marketId: '0x...' })
   *
   * console.log(market?.ticker, market?.minPriceTickSize)
   * ```
   *
   * @throws `FetchDerivativeMarketError`
   */
  fetchMarket(
    request: FetchDerivativeMarketRequest,
    options?: RequestOptions,
  ): Promise<DerivativeMarket | undefined>
  /**
   * Fetches every perpetual and expiry market with one of the given statuses, by
   * default the active ones. Prices, tick sizes and minimum notionals are
   * human-readable. Leaves out the markets of quote tokens whose decimals are not
   * known.
   *
   * @example
   * ```ts
   * const markets = await client.derivatives.fetchMarkets()
   * const paused = await client.derivatives.fetchMarkets({
   *   marketStatus: 'paused',
   * })
   * ```
   *
   * @throws `FetchDerivativeMarketsError`
   */
  fetchMarkets(
    request?: FetchDerivativeMarketsRequest,
    options?: RequestOptions,
  ): Promise<readonly DerivativeMarket[]>
  /**
   * Fetches the open buy and sell orders of a market by price level, with
   * human-readable prices and quantities. There are none, at sequence `0n`, for
   * a market without any orders yet.
   *
   * @example
   * ```ts
   * const { buys, sells } = await client.derivatives.fetchOrderbook({
   *   marketId: '0x...',
   *   depth: 10,
   * })
   * ```
   *
   * @throws `FetchDerivativeOrderbookError`
   */
  fetchOrderbook(
    request: FetchDerivativeOrderbookRequest,
    options?: RequestOptions,
  ): Promise<DerivativeOrderbook>
  /**
   * Lists orders with human-readable prices, by default the open ones. The most
   * recently updated come first when filtered by market or subaccount, otherwise
   * they are in no particular order. Pages move along when orders are placed or
   * canceled in the meantime. Leaves out orders of unsupported market types, such
   * as binary options.
   *
   * @example
   * ```ts
   * const orders = client.derivatives.listOrders({
   *   marketId: '0x...',
   *   subaccountId: '0x...',
   * })
   *
   * for await (const { items } of orders) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListDerivativeOrdersError`
   */
  listOrders(
    request?: ListDerivativeOrdersRequest,
    options?: RequestOptions,
  ): Paginated<DerivativeOrder>
  /**
   * Lists open positions with human-readable prices and margins, in no
   * particular order. Pages move along when positions are opened or closed in
   * the meantime. Leaves out positions in unsupported market types, such as
   * binary options.
   *
   * @example
   * ```ts
   * const positions = client.derivatives.listPositions({
   *   subaccountId: '0x...',
   * })
   *
   * for await (const { items } of positions) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListPositionsError`
   */
  listPositions(
    request?: ListPositionsRequest,
    options?: RequestOptions,
  ): Paginated<DerivativePosition>
  /**
   * Lists trades from the newest to the oldest, with human-readable prices and
   * amounts. Needs at least a market, a subaccount, an account or a `cid`.
   * Leaves out trades of unsupported market types, such as binary options.
   *
   * @example
   * ```ts
   * const trades = client.derivatives.listTrades({
   *   marketId: '0x...',
   *   limit: 50,
   * })
   * const { items } = await trades.firstPage()
   * ```
   *
   * @throws `ListDerivativeTradesError`
   */
  listTrades(
    request: ListDerivativeTradesRequest,
    options?: RequestOptions,
  ): Paginated<DerivativeTrade>
  /**
   * Lists the past funding rates of a perpetual market, from the newest to the
   * oldest.
   *
   * @example
   * ```ts
   * const rates = client.derivatives.listFundingRates({
   *   marketId: '0x...',
   *   limit: 24,
   * })
   * const { items } = await rates.firstPage()
   * ```
   *
   * @throws `ListFundingRatesError`
   */
  listFundingRates(
    request: ListFundingRatesRequest,
    options?: RequestOptions,
  ): Paginated<FundingRate>
  /**
   * Subscribes to the orderbook of a market. Each item is the whole orderbook,
   * up to `depth`. It is loaded again when updates were missed.
   *
   * @example
   * ```ts
   * const orderbooks = client.derivatives.subscribeOrderbook({
   *   marketId: '0x...',
   *   depth: 1,
   * })
   *
   * for await (const { buys, sells } of orderbooks) {
   *   console.log(buys[0]?.price, sells[0]?.price)
   * }
   * ```
   *
   * @throws `SubscribeDerivativeOrderbookError`
   */
  subscribeOrderbook(
    request: SubscribeDerivativeOrderbookRequest,
    options?: SubscribeOptions,
  ): Subscription<DerivativeOrderbook>
  /**
   * Subscribes to positions. A position is an item each time it changes, and
   * has the quantity `'0'` once it is closed. Leaves out positions in unsupported
   * market types, such as binary options.
   *
   * @example
   * ```ts
   * const positions = client.derivatives.subscribePositions({
   *   accountAddress: 'inj1...',
   * })
   *
   * for await (const { ticker, quantity } of positions) {
   *   console.log(ticker, quantity)
   * }
   * ```
   *
   * @throws `SubscribePositionsError`
   */
  subscribePositions(
    request?: SubscribePositionsRequest,
    options?: SubscribeOptions,
  ): Subscription<DerivativePosition>
  /**
   * Subscribes to orders. An order is an item each time it is placed, filled or
   * canceled: look at its `state`. Leaves out orders of unsupported market types,
   * such as binary options. Several `marketIds` are filtered by the client, from
   * the orders of every market.
   *
   * @example
   * ```ts
   * const orders = client.derivatives.subscribeOrders({
   *   subaccountId: '0x...',
   * })
   *
   * for await (const { orderHash, state } of orders) {
   *   console.log(orderHash, state)
   * }
   * ```
   *
   * @throws `SubscribeDerivativeOrdersError`
   */
  subscribeOrders(
    request?: SubscribeDerivativeOrdersRequest,
    options?: SubscribeOptions,
  ): Subscription<DerivativeOrder>
  /**
   * Builds the message of a limit order without sending it, to batch it with
   * others or to simulate it. Needs no signer when `sender` is given.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down. Pass `expirationBlock` to sign with EIP-712 V1.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.preparePlaceLimitOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '25.5',
   *   quantity: '10',
   *   leverage: '5',
   * })
   * ```
   *
   * @throws `PreparePlaceDerivativeLimitOrderError`
   */
  preparePlaceLimitOrder(
    request: PreparePlaceDerivativeLimitOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a market order without sending it, to batch it with
   * others or to simulate it. Needs no signer when `sender` is given.
   *
   * The `price` is the worst one to accept.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.preparePlaceMarketOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderType: 'sell',
   *   price: '24',
   *   quantity: '10',
   *   reduceOnly: true,
   * })
   * ```
   *
   * @throws `PreparePlaceDerivativeMarketOrderError`
   */
  preparePlaceMarketOrder(
    request: PreparePlaceDerivativeMarketOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that cancels an order of any type without sending it, to
   * batch it with others or to simulate it. Needs no signer when `sender` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.prepareCancelOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderHash: '0x...',
   * })
   * ```
   *
   * @throws `PrepareCancelDerivativeOrderError`
   */
  prepareCancelOrder(
    request: PrepareCancelDerivativeOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that adds margin to a position without sending it, to
   * batch it with others or to simulate it. Needs no signer when `sender` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.prepareIncreaseMargin({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   amount: '50',
   * })
   * ```
   *
   * @throws `PrepareIncreaseMarginError`
   */
  prepareIncreaseMargin(
    request: PrepareIncreaseMarginRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that takes margin out of a position without sending it,
   * to batch it with others or to simulate it. Needs no signer when `sender` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.prepareDecreaseMargin({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   amount: '50',
   * })
   * ```
   *
   * @throws `PrepareDecreaseMarginError`
   */
  prepareDecreaseMargin(
    request: PrepareDecreaseMarginRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that cancels and creates several orders at once without
   * sending it, to batch it with others or to simulate it. Needs no signer when
   * `sender` is given.
   *
   * Prices and quantities are rounded to the tick sizes of their market, unless
   * `strictTick` or `skipRounding` is set on the order. The price of a buy order is
   * rounded down and the one of a sell order up, so it is never worse than asked
   * for. The quantity is rounded down.
   *
   * An order that can't be canceled or placed does not fail the transaction, nor
   * the other orders.
   *
   * @example
   * ```ts
   * const msg = await client.derivatives.prepareBatchUpdateOrders({
   *   sender: 'inj1...',
   *   cancelAllMarketIds: ['0x...'],
   *   createLimitOrders: [
   *     {
   *       marketId: '0x...',
   *       orderType: 'buyPostOnly',
   *       price: '25.5',
   *       quantity: '10',
   *       leverage: '5',
   *     },
   *   ],
   * })
   * ```
   *
   * @throws `PrepareBatchUpdateDerivativeOrdersError`
   */
  prepareBatchUpdateOrders(
    request: PrepareBatchUpdateDerivativeOrdersRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type DerivativesWriteActions = {
  /**
   * Places a limit order for the signer. Resolves once the transaction is in a
   * block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down. Pass `expirationBlock` to sign with EIP-712 V1.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.placeLimitOrder({
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '25.5',
   *   quantity: '10',
   *   leverage: '5',
   * })
   * ```
   *
   * @throws `PlaceDerivativeLimitOrderError`
   */
  placeLimitOrder(
    request: PlaceDerivativeLimitOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  placeLimitOrder(
    request: PlaceDerivativeLimitOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  placeLimitOrder(
    request: PlaceDerivativeLimitOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Places a market order for the signer. Resolves once the transaction is in a
   * block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * The `price` is the worst one to accept.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.placeMarketOrder({
   *   marketId: '0x...',
   *   orderType: 'sell',
   *   price: '24',
   *   quantity: '10',
   *   reduceOnly: true,
   * })
   * ```
   *
   * @throws `PlaceDerivativeMarketOrderError`
   */
  placeMarketOrder(
    request: PlaceDerivativeMarketOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  placeMarketOrder(
    request: PlaceDerivativeMarketOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  placeMarketOrder(
    request: PlaceDerivativeMarketOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Cancels an order of the signer, of any type. Resolves once the transaction
   * is in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.cancelOrder({
   *   marketId: '0x...',
   *   orderHash: '0x...',
   * })
   * ```
   *
   * @throws `CancelDerivativeOrderError`
   */
  cancelOrder(
    request: CancelDerivativeOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  cancelOrder(
    request: CancelDerivativeOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  cancelOrder(
    request: CancelDerivativeOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Adds margin to a position of the signer. Resolves once the transaction is
   * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.increaseMargin({
   *   marketId: '0x...',
   *   amount: '50',
   * })
   * ```
   *
   * @throws `IncreaseMarginError`
   */
  increaseMargin(
    request: IncreaseMarginRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  increaseMargin(
    request: IncreaseMarginRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  increaseMargin(
    request: IncreaseMarginRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Takes margin out of a position of the signer. Resolves once the transaction
   * is in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.decreaseMargin({
   *   marketId: '0x...',
   *   amount: '50',
   * })
   * ```
   *
   * @throws `DecreaseMarginError`
   */
  decreaseMargin(
    request: DecreaseMarginRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  decreaseMargin(
    request: DecreaseMarginRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  decreaseMargin(
    request: DecreaseMarginRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Cancels and creates several orders of the signer in one message. Resolves
   * once the transaction is in a block or, with `confirm: 'broadcast'`, once
   * the node accepted it.
   *
   * Prices and quantities are rounded to the tick sizes of their market, unless
   * `strictTick` or `skipRounding` is set on the order. The price of a buy order is
   * rounded down and the one of a sell order up, so it is never worse than asked
   * for. The quantity is rounded down.
   *
   * An order that can't be canceled or placed does not fail the transaction, nor
   * the other orders.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.derivatives.batchUpdateOrders({
   *   cancelAllMarketIds: ['0x...'],
   *   createLimitOrders: [
   *     {
   *       marketId: '0x...',
   *       orderType: 'buyPostOnly',
   *       price: '25.5',
   *       quantity: '10',
   *       leverage: '5',
   *     },
   *   ],
   * })
   * ```
   *
   * @throws `BatchUpdateDerivativeOrdersError`
   */
  batchUpdateOrders(
    request: BatchUpdateDerivativeOrdersRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  batchUpdateOrders(
    request: BatchUpdateDerivativeOrdersRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  batchUpdateOrders(
    request: BatchUpdateDerivativeOrdersRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type DerivativesScope = {
  readonly derivatives: DerivativesReadActions
}

export type DerivativesSigningScope = {
  readonly derivatives: DerivativesReadActions & DerivativesWriteActions
}

const bindReadActions = (context: ClientContext): DerivativesReadActions => ({
  fetchMarket: (request, options) => fetchMarket(context, request, options),
  fetchMarkets: (request, options) => fetchMarkets(context, request, options),
  fetchOrderbook: (request, options) =>
    fetchOrderbook(context, request, options),
  listOrders: (request, options) => listOrders(context, request, options),
  listPositions: (request, options) => listPositions(context, request, options),
  listTrades: (request, options) => listTrades(context, request, options),
  listFundingRates: (request, options) =>
    listFundingRates(context, request, options),
  subscribeOrderbook: (request, options) =>
    subscribeOrderbook(context, request, options),
  subscribePositions: (request, options) =>
    subscribePositions(context, request, options),
  subscribeOrders: (request, options) =>
    subscribeOrders(context, request, options),
  preparePlaceLimitOrder: (request, options) =>
    preparePlaceLimitOrder(context, request, options),
  preparePlaceMarketOrder: (request, options) =>
    preparePlaceMarketOrder(context, request, options),
  prepareCancelOrder: (request, options) =>
    prepareCancelOrder(context, request, options),
  prepareIncreaseMargin: (request, options) =>
    prepareIncreaseMargin(context, request, options),
  prepareDecreaseMargin: (request, options) =>
    prepareDecreaseMargin(context, request, options),
  prepareBatchUpdateOrders: (request, options) =>
    prepareBatchUpdateOrders(context, request, options),
})

const bindWriteActions = (
  context: SigningClientContext,
): DerivativesWriteActions => ({
  placeLimitOrder: (
    request: PlaceDerivativeLimitOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => placeLimitOrder(context, request, options),
  placeMarketOrder: (
    request: PlaceDerivativeMarketOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => placeMarketOrder(context, request, options),
  cancelOrder: (
    request: CancelDerivativeOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => cancelOrder(context, request, options),
  increaseMargin: (
    request: IncreaseMarginRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => increaseMargin(context, request, options),
  decreaseMargin: (
    request: DecreaseMarginRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => decreaseMargin(context, request, options),
  batchUpdateOrders: (
    request: BatchUpdateDerivativeOrdersRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => batchUpdateOrders(context, request, options),
})

/**
 * Adds `client.derivatives`: perpetual and expiry markets, orderbooks, orders,
 * positions, trades and funding rates. Placing orders needs a client with a
 * signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(derivatives())
 * const markets = await client.derivatives.fetchMarkets()
 * ```
 */
export const derivatives = (): ClientDecorator<
  DerivativesScope,
  DerivativesSigningScope
> => {
  function decorate(context: SigningClientContext): DerivativesSigningScope
  function decorate(context: ClientContext): DerivativesScope
  function decorate(context: ClientContext): DerivativesScope {
    const readActions = bindReadActions(context)

    return {
      derivatives: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
