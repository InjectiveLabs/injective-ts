import { listOrders } from './listOrders.js'
import { listTrades } from './listTrades.js'
import { fetchMarket } from './fetchMarket.js'
import { cancelOrder } from './cancelOrder.js'
import { fetchMarkets } from './fetchMarkets.js'
import { isSigningContext } from '../context.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { subscribeTrades } from './subscribeTrades.js'
import { subscribeOrders } from './subscribeOrders.js'
import { placeLimitOrder } from './placeLimitOrder.js'
import { placeMarketOrder } from './placeMarketOrder.js'
import { batchUpdateOrders } from './batchUpdateOrders.js'
import { prepareCancelOrder } from './prepareCancelOrder.js'
import { subscribeOrderbook } from './subscribeOrderbook.js'
import { preparePlaceLimitOrder } from './preparePlaceLimitOrder.js'
import { preparePlaceMarketOrder } from './preparePlaceMarketOrder.js'
import { prepareBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import type { ListSpotOrdersRequest } from './listOrders.js'
import type { ListSpotTradesRequest } from './listTrades.js'
import type { FetchSpotMarketRequest } from './fetchMarket.js'
import type { FetchSpotMarketsRequest } from './fetchMarkets.js'
import type { FetchSpotOrderbookRequest } from './fetchOrderbook.js'
import type { SubscribeSpotTradesRequest } from './subscribeTrades.js'
import type { SubscribeSpotOrdersRequest } from './subscribeOrders.js'
import type { SubscribeSpotOrderbookRequest } from './subscribeOrderbook.js'
import type {
  SpotOrder,
  SpotTrade,
  SpotMarket,
  SpotOrderbook,
} from './types.js'
import type {
  CancelSpotOrderRequest,
  PrepareCancelSpotOrderRequest,
} from './prepareCancelOrder.js'
import type {
  PlaceSpotLimitOrderRequest,
  PreparePlaceSpotLimitOrderRequest,
} from './preparePlaceLimitOrder.js'
import type {
  PlaceSpotMarketOrderRequest,
  PreparePlaceSpotMarketOrderRequest,
} from './preparePlaceMarketOrder.js'
import type {
  BatchUpdateSpotOrdersRequest,
  PrepareBatchUpdateSpotOrdersRequest,
} from './prepareBatchUpdateOrders.js'
import type {
  TxReceipt,
  Paginated,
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

export type SpotReadActions = {
  /**
   * Fetches a spot market. It is `undefined` when there is no such market, or
   * when the decimals of its tokens are not known.
   *
   * @example
   * ```ts
   * const market = await client.spot.fetchMarket({ marketId: '0x...' })
   *
   * console.log(market?.ticker) // 'INJ/USDT'
   * ```
   *
   * @throws `FetchSpotMarketError`
   */
  fetchMarket(
    request: FetchSpotMarketRequest,
    options?: RequestOptions,
  ): Promise<SpotMarket | undefined>
  /**
   * Fetches every spot market with one of the given statuses, the active ones by
   * default. Leaves out those with tokens whose decimals are not known.
   *
   * @example
   * ```ts
   * const markets = await client.spot.fetchMarkets({ baseDenom: 'inj' })
   * ```
   *
   * @throws `FetchSpotMarketsError`
   */
  fetchMarkets(
    request?: FetchSpotMarketsRequest,
    options?: RequestOptions,
  ): Promise<readonly SpotMarket[]>
  /**
   * Fetches the orderbook of a spot market, with human-readable prices and
   * quantities. It is empty, at sequence `0n`, for a market without any orders
   * yet.
   *
   * @example
   * ```ts
   * const { buys, sells } = await client.spot.fetchOrderbook({
   *   marketId: '0x...',
   *   depth: 10,
   * })
   * ```
   *
   * @throws `FetchSpotOrderbookError`
   */
  fetchOrderbook(
    request: FetchSpotOrderbookRequest,
    options?: RequestOptions,
  ): Promise<SpotOrderbook>
  /**
   * Lists spot orders, only open ones by default. The newest come first when
   * filtered by market or subaccount, otherwise they are in no particular
   * order. An order can show up on two pages when others are placed in between.
   *
   * @example
   * ```ts
   * const orders = client.spot.listOrders({
   *   marketId: '0x...',
   *   subaccountId: '0x...',
   * })
   *
   * for await (const { items } of orders) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListSpotOrdersError`
   */
  listOrders(
    request?: ListSpotOrdersRequest,
    options?: RequestOptions,
  ): Paginated<SpotOrder>
  /**
   * Lists the spot trades of a market, a subaccount, an account or a `cid`, the
   * newest first. Each side of a trade is an item of its own. A trade can show
   * up on two pages when there are new ones in between.
   *
   * @example
   * ```ts
   * const trades = client.spot.listTrades({
   *   marketId: '0x...',
   *   executionSide: 'taker',
   * })
   * const { items } = await trades.firstPage()
   * ```
   *
   * @throws `ListSpotTradesError`
   */
  listTrades(
    request: ListSpotTradesRequest,
    options?: RequestOptions,
  ): Paginated<SpotTrade>
  /**
   * Builds the message of a spot limit order without sending it, to batch it
   * with others or to simulate it. Needs no signer when `sender` is given.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down. Pass `expirationBlock` to sign with EIP-712 V1.
   *
   * @example
   * ```ts
   * const msg = await client.spot.preparePlaceLimitOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '25.5',
   *   quantity: '10',
   * })
   * ```
   *
   * @throws `PreparePlaceSpotLimitOrderError`
   */
  preparePlaceLimitOrder(
    request: PreparePlaceSpotLimitOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a spot market order without sending it, to batch it
   * with others or to simulate it. `price` is the worst one to accept. Needs no
   * signer when `sender` is given.
   *
   * The price and the quantity are rounded to the tick sizes of the market, unless
   * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
   * down and the one of a sell order up, so it is never worse than asked for. The
   * quantity is rounded down.
   *
   * @example
   * ```ts
   * const msg = await client.spot.preparePlaceMarketOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '26',
   *   quantity: '10',
   * })
   * ```
   *
   * @throws `PreparePlaceSpotMarketOrderError`
   */
  preparePlaceMarketOrder(
    request: PreparePlaceSpotMarketOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that cancels a spot order without sending it, to batch
   * it with others or to simulate it. Needs no signer when `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.spot.prepareCancelOrder({
   *   sender: 'inj1...',
   *   marketId: '0x...',
   *   orderHash: '0x...',
   * })
   * ```
   *
   * @throws `PrepareCancelSpotOrderError`
   */
  prepareCancelOrder(
    request: PrepareCancelSpotOrderRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that cancels and places several spot orders without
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
   * const msg = await client.spot.prepareBatchUpdateOrders({
   *   sender: 'inj1...',
   *   cancelAllMarketIds: ['0x...'],
   *   createLimitOrders: [
   *     { marketId: '0x...', orderType: 'buy', price: '25', quantity: '1' },
   *     { marketId: '0x...', orderType: 'sell', price: '26', quantity: '1' },
   *   ],
   * })
   * ```
   *
   * @throws `PrepareBatchUpdateSpotOrdersError`
   */
  prepareBatchUpdateOrders(
    request: PrepareBatchUpdateSpotOrdersRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Subscribes to the orderbook of a spot market. Each item is the whole
   * orderbook, up to `depth`. It is loaded again when updates were missed.
   *
   * @example
   * ```ts
   * const orderbooks = client.spot.subscribeOrderbook({
   *   marketId: '0x...',
   *   depth: 1,
   * })
   *
   * for await (const { buys, sells } of orderbooks) {
   *   console.log(buys[0]?.price, sells[0]?.price)
   * }
   * ```
   *
   * @throws `SubscribeSpotOrderbookError`
   */
  subscribeOrderbook(
    request: SubscribeSpotOrderbookRequest,
    options?: SubscribeOptions,
  ): Subscription<SpotOrderbook>
  /**
   * Subscribes to spot trades. Each side of a trade is an item of its own: pass
   * `executionSide: 'taker'` to see every trade once.
   *
   * @example
   * ```ts
   * const trades = client.spot.subscribeTrades({
   *   marketIds: ['0x...'],
   *   executionSide: 'taker',
   * })
   *
   * for await (const { price, quantity } of trades) {
   *   console.log(price, quantity)
   * }
   * ```
   *
   * @throws `SubscribeSpotTradesError`
   */
  subscribeTrades(
    request?: SubscribeSpotTradesRequest,
    options?: SubscribeOptions,
  ): Subscription<SpotTrade>
  /**
   * Subscribes to spot orders. An order is an item each time it is placed,
   * filled or canceled: look at its `state`. Several `marketIds` are filtered by
   * the client, from the orders of every market.
   *
   * @example
   * ```ts
   * const orders = client.spot.subscribeOrders({ subaccountId: '0x...' })
   *
   * for await (const { orderHash, state } of orders) {
   *   console.log(orderHash, state)
   * }
   * ```
   *
   * @throws `SubscribeSpotOrdersError`
   */
  subscribeOrders(
    request?: SubscribeSpotOrdersRequest,
    options?: SubscribeOptions,
  ): Subscription<SpotOrder>
}

export type SpotWriteActions = {
  /**
   * Places a spot limit order. Resolves once the transaction is in a block or,
   * with `confirm: 'broadcast'`, once the node accepted it.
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
   * const { txHash } = await client.spot.placeLimitOrder({
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '25.5',
   *   quantity: '10',
   * })
   * ```
   *
   * @throws `PlaceSpotLimitOrderError`
   */
  placeLimitOrder(
    request: PlaceSpotLimitOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  placeLimitOrder(
    request: PlaceSpotLimitOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  placeLimitOrder(
    request: PlaceSpotLimitOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Places a spot market order. `price` is the worst one to accept. Resolves
   * once the transaction is in a block or, with `confirm: 'broadcast'`, once
   * the node accepted it.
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
   * const { txHash } = await client.spot.placeMarketOrder({
   *   marketId: '0x...',
   *   orderType: 'buy',
   *   price: '26',
   *   quantity: '10',
   * })
   * ```
   *
   * @throws `PlaceSpotMarketOrderError`
   */
  placeMarketOrder(
    request: PlaceSpotMarketOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  placeMarketOrder(
    request: PlaceSpotMarketOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  placeMarketOrder(
    request: PlaceSpotMarketOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Cancels a spot order, by its hash or by the id that you gave it. Resolves
   * once the transaction is in a block or, with `confirm: 'broadcast'`, once
   * the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.spot.cancelOrder({
   *   marketId: '0x...',
   *   orderHash: '0x...',
   * })
   * ```
   *
   * @throws `CancelSpotOrderError`
   */
  cancelOrder(
    request: CancelSpotOrderRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  cancelOrder(
    request: CancelSpotOrderRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  cancelOrder(
    request: CancelSpotOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Cancels and places several spot orders in one message. Orders are canceled
   * before new ones are placed. Resolves once the transaction is in a block or,
   * with `confirm: 'broadcast'`, once the node accepted it.
   *
   * Prices and quantities are rounded to the tick sizes of their market, unless
   * `strictTick` or `skipRounding` is set on the order. The price of a buy order is
   * rounded down and the one of a sell order up, so it is never worse than asked
   * for. The quantity is rounded down.
   *
   * An order that can't be canceled or placed does not fail the transaction,
   * nor the other orders.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.spot.batchUpdateOrders({
   *   cancelAllMarketIds: ['0x...'],
   *   createLimitOrders: [
   *     { marketId: '0x...', orderType: 'buy', price: '25', quantity: '1' },
   *     { marketId: '0x...', orderType: 'sell', price: '26', quantity: '1' },
   *   ],
   * })
   * ```
   *
   * @throws `BatchUpdateSpotOrdersError`
   */
  batchUpdateOrders(
    request: BatchUpdateSpotOrdersRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  batchUpdateOrders(
    request: BatchUpdateSpotOrdersRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  batchUpdateOrders(
    request: BatchUpdateSpotOrdersRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type SpotScope = {
  readonly spot: SpotReadActions
}

export type SpotSigningScope = {
  readonly spot: SpotReadActions & SpotWriteActions
}

const bindReadActions = (context: ClientContext): SpotReadActions => ({
  fetchMarket: (request, options) => fetchMarket(context, request, options),
  fetchMarkets: (request, options) => fetchMarkets(context, request, options),
  fetchOrderbook: (request, options) =>
    fetchOrderbook(context, request, options),
  listOrders: (request, options) => listOrders(context, request, options),
  listTrades: (request, options) => listTrades(context, request, options),
  preparePlaceLimitOrder: (request, options) =>
    preparePlaceLimitOrder(context, request, options),
  preparePlaceMarketOrder: (request, options) =>
    preparePlaceMarketOrder(context, request, options),
  prepareCancelOrder: (request, options) =>
    prepareCancelOrder(context, request, options),
  prepareBatchUpdateOrders: (request, options) =>
    prepareBatchUpdateOrders(context, request, options),
  subscribeOrderbook: (request, options) =>
    subscribeOrderbook(context, request, options),
  subscribeTrades: (request, options) =>
    subscribeTrades(context, request, options),
  subscribeOrders: (request, options) =>
    subscribeOrders(context, request, options),
})

const bindWriteActions = (context: SigningClientContext): SpotWriteActions => ({
  placeLimitOrder: (
    request: PlaceSpotLimitOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => placeLimitOrder(context, request, options),
  placeMarketOrder: (
    request: PlaceSpotMarketOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => placeMarketOrder(context, request, options),
  cancelOrder: (
    request: CancelSpotOrderRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => cancelOrder(context, request, options),
  batchUpdateOrders: (
    request: BatchUpdateSpotOrdersRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => batchUpdateOrders(context, request, options),
})

/**
 * Adds `client.spot`: spot markets, orderbooks, trades and orders. Trading
 * needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(spot())
 * const markets = await client.spot.fetchMarkets()
 * ```
 */
export const spot = (): ClientDecorator<SpotScope, SpotSigningScope> => {
  function decorate(context: SigningClientContext): SpotSigningScope
  function decorate(context: ClientContext): SpotScope
  function decorate(context: ClientContext): SpotScope {
    const readActions = bindReadActions(context)

    return {
      spot: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
