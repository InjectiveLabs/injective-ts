import { ServiceType } from '@protobuf-ts/runtime-rpc'
import { defineMessage } from '../../encoding/define-message.js'
import type { IndexerMethod } from '../trading/callIndexer.js'
import type { FieldEntry } from '../../encoding/define-message.js'

export type TokenMetaMessage = {
  readonly decimals: number
}

export type SpotMarketMessage = {
  readonly marketId: string
  readonly marketStatus: string
  readonly ticker: string
  readonly baseDenom: string
  readonly baseTokenMeta?: TokenMetaMessage
  readonly quoteDenom: string
  readonly quoteTokenMeta?: TokenMetaMessage
  readonly makerFeeRate: string
  readonly takerFeeRate: string
  readonly minPriceTickSize: string
  readonly minQuantityTickSize: string
  readonly minNotional: string
}

export type PriceLevelMessage = {
  readonly price: string
  readonly quantity: string
  readonly timestamp: bigint
}

export type PriceLevelUpdateMessage = PriceLevelMessage & {
  readonly isActive: boolean
}

export type OrderbookMessage = {
  readonly buys: readonly PriceLevelMessage[]
  readonly sells: readonly PriceLevelMessage[]
  readonly sequence: bigint
}

export type OrderbookUpdatesMessage = {
  readonly marketId: string
  readonly sequence: bigint
  readonly buys: readonly PriceLevelUpdateMessage[]
  readonly sells: readonly PriceLevelUpdateMessage[]
}

export type SpotOrderMessage = {
  readonly orderHash: string
  readonly orderSide: string
  readonly marketId: string
  readonly subaccountId: string
  readonly price: string
  readonly quantity: string
  readonly unfilledQuantity: string
  readonly feeRecipient: string
  readonly state: string
  readonly createdAt: bigint
  readonly updatedAt: bigint
  readonly txHash: string
  readonly cid: string
}

export type SpotTradeMessage = {
  readonly orderHash: string
  readonly subaccountId: string
  readonly marketId: string
  readonly tradeExecutionType: string
  readonly tradeDirection: string
  readonly price?: PriceLevelMessage
  readonly fee: string
  readonly executedAt: bigint
  readonly feeRecipient: string
  readonly tradeId: string
  readonly executionSide: string
  readonly cid: string
}

export type MarketInput = { readonly marketId: string }

export type MarketsInput = {
  readonly marketStatus: string
  readonly baseDenom: string
  readonly quoteDenom: string
}

export type OrderbookInput = MarketInput & { readonly depth: number }

export type OrdersInput = {
  readonly marketId: string
  readonly orderSide: string
  readonly subaccountId: string
  readonly skip: bigint
  readonly limit: number
  readonly marketIds: readonly string[]
  readonly includeInactive: boolean
  readonly cid: string
}

export type TradesInput = {
  readonly marketId: string
  readonly executionSide: string
  readonly direction: string
  readonly subaccountId: string
  readonly skip: bigint
  readonly limit: number
  readonly marketIds: readonly string[]
  readonly subaccountIds: readonly string[]
  readonly accountAddress: string
  readonly cid: string
}

export type OrderbookUpdatesInput = { readonly marketIds: readonly string[] }

export type MarketOutput = { readonly market?: SpotMarketMessage }

export type MarketsOutput = { readonly markets: readonly SpotMarketMessage[] }

export type OrderbookOutput = { readonly orderbook?: OrderbookMessage }

export type OrdersOutput = { readonly orders: readonly SpotOrderMessage[] }

export type TradesOutput = { readonly trades: readonly SpotTradeMessage[] }

export type OrderbookUpdatesOutput = {
  readonly orderbookLevelUpdates?: OrderbookUpdatesMessage
}

export type OrderOutput = { readonly order?: SpotOrderMessage }

export type TradeOutput = { readonly trade?: SpotTradeMessage }

const ORDERS_FIELDS: readonly FieldEntry[] = [
  [1, 'market_id', 'string'],
  [2, 'order_side', 'string'],
  [3, 'subaccount_id', 'string'],
  [4, 'skip', 'uint64'],
  [5, 'limit', 'sint32'],
  [8, 'market_ids', 'string', 'repeated'],
  [9, 'include_inactive', 'bool'],
  [12, 'cid', 'string'],
]

const TRADES_FIELDS: readonly FieldEntry[] = [
  [1, 'market_id', 'string'],
  [2, 'execution_side', 'string'],
  [3, 'direction', 'string'],
  [4, 'subaccount_id', 'string'],
  [5, 'skip', 'uint64'],
  [6, 'limit', 'sint32'],
  [9, 'market_ids', 'string', 'repeated'],
  [10, 'subaccount_ids', 'string', 'repeated'],
  [13, 'account_address', 'string'],
  [14, 'cid', 'string'],
]

const TokenMeta = /* @__PURE__ */ defineMessage<TokenMetaMessage>(
  'injective_spot_exchange_rpc.TokenMeta',
  [[5, 'decimals', 'sint32']],
)

const SpotMarketInfo = /* @__PURE__ */ defineMessage<SpotMarketMessage>(
  'injective_spot_exchange_rpc.SpotMarketInfo',
  [
    [1, 'market_id', 'string'],
    [2, 'market_status', 'string'],
    [3, 'ticker', 'string'],
    [4, 'base_denom', 'string'],
    [5, 'base_token_meta', () => TokenMeta],
    [6, 'quote_denom', 'string'],
    [7, 'quote_token_meta', () => TokenMeta],
    [8, 'maker_fee_rate', 'string'],
    [9, 'taker_fee_rate', 'string'],
    [11, 'min_price_tick_size', 'string'],
    [12, 'min_quantity_tick_size', 'string'],
    [13, 'min_notional', 'string'],
  ],
)

const PriceLevel = /* @__PURE__ */ defineMessage<PriceLevelMessage>(
  'injective_spot_exchange_rpc.PriceLevel',
  [
    [1, 'price', 'string'],
    [2, 'quantity', 'string'],
    [3, 'timestamp', 'sint64'],
  ],
)

const PriceLevelUpdate = /* @__PURE__ */ defineMessage<PriceLevelUpdateMessage>(
  'injective_spot_exchange_rpc.PriceLevelUpdate',
  [
    [1, 'price', 'string'],
    [2, 'quantity', 'string'],
    [3, 'is_active', 'bool'],
    [4, 'timestamp', 'sint64'],
  ],
)

const Orderbook = /* @__PURE__ */ defineMessage<OrderbookMessage>(
  'injective_spot_exchange_rpc.SpotLimitOrderbookV2',
  [
    [1, 'buys', () => PriceLevel, 'repeated'],
    [2, 'sells', () => PriceLevel, 'repeated'],
    [3, 'sequence', 'uint64'],
  ],
)

const OrderbookLevelUpdates =
  /* @__PURE__ */ defineMessage<OrderbookUpdatesMessage>(
    'injective_spot_exchange_rpc.OrderbookLevelUpdates',
    [
      [1, 'market_id', 'string'],
      [2, 'sequence', 'uint64'],
      [3, 'buys', () => PriceLevelUpdate, 'repeated'],
      [4, 'sells', () => PriceLevelUpdate, 'repeated'],
    ],
  )

const SpotLimitOrder = /* @__PURE__ */ defineMessage<SpotOrderMessage>(
  'injective_spot_exchange_rpc.SpotLimitOrder',
  [
    [1, 'order_hash', 'string'],
    [2, 'order_side', 'string'],
    [3, 'market_id', 'string'],
    [4, 'subaccount_id', 'string'],
    [5, 'price', 'string'],
    [6, 'quantity', 'string'],
    [7, 'unfilled_quantity', 'string'],
    [9, 'fee_recipient', 'string'],
    [10, 'state', 'string'],
    [11, 'created_at', 'sint64'],
    [12, 'updated_at', 'sint64'],
    [13, 'tx_hash', 'string'],
    [14, 'cid', 'string'],
  ],
)

const SpotTrade = /* @__PURE__ */ defineMessage<SpotTradeMessage>(
  'injective_spot_exchange_rpc.SpotTrade',
  [
    [1, 'order_hash', 'string'],
    [2, 'subaccount_id', 'string'],
    [3, 'market_id', 'string'],
    [4, 'trade_execution_type', 'string'],
    [5, 'trade_direction', 'string'],
    [6, 'price', () => PriceLevel],
    [7, 'fee', 'string'],
    [8, 'executed_at', 'sint64'],
    [9, 'fee_recipient', 'string'],
    [10, 'trade_id', 'string'],
    [11, 'execution_side', 'string'],
    [12, 'cid', 'string'],
  ],
)

const MarketRequest = /* @__PURE__ */ defineMessage<MarketInput>(
  'injective_spot_exchange_rpc.MarketRequest',
  [[1, 'market_id', 'string']],
)

const MarketResponse = /* @__PURE__ */ defineMessage<MarketOutput>(
  'injective_spot_exchange_rpc.MarketResponse',
  [[1, 'market', () => SpotMarketInfo]],
)

const MarketsRequest = /* @__PURE__ */ defineMessage<MarketsInput>(
  'injective_spot_exchange_rpc.MarketsRequest',
  [
    [1, 'market_status', 'string'],
    [2, 'base_denom', 'string'],
    [3, 'quote_denom', 'string'],
  ],
)

const MarketsResponse = /* @__PURE__ */ defineMessage<MarketsOutput>(
  'injective_spot_exchange_rpc.MarketsResponse',
  [[1, 'markets', () => SpotMarketInfo, 'repeated']],
)

const OrderbookRequest = /* @__PURE__ */ defineMessage<OrderbookInput>(
  'injective_spot_exchange_rpc.OrderbookV2Request',
  [
    [1, 'market_id', 'string'],
    [2, 'depth', 'sint32'],
  ],
)

const OrderbookResponse = /* @__PURE__ */ defineMessage<OrderbookOutput>(
  'injective_spot_exchange_rpc.OrderbookV2Response',
  [[1, 'orderbook', () => Orderbook]],
)

const OrdersRequest = /* @__PURE__ */ defineMessage<OrdersInput>(
  'injective_spot_exchange_rpc.OrdersRequest',
  ORDERS_FIELDS,
)

const OrdersResponse = /* @__PURE__ */ defineMessage<OrdersOutput>(
  'injective_spot_exchange_rpc.OrdersResponse',
  [[1, 'orders', () => SpotLimitOrder, 'repeated']],
)

const TradesRequest = /* @__PURE__ */ defineMessage<TradesInput>(
  'injective_spot_exchange_rpc.TradesRequest',
  TRADES_FIELDS,
)

const TradesResponse = /* @__PURE__ */ defineMessage<TradesOutput>(
  'injective_spot_exchange_rpc.TradesResponse',
  [[1, 'trades', () => SpotTrade, 'repeated']],
)

const StreamOrderbookUpdateRequest =
  /* @__PURE__ */ defineMessage<OrderbookUpdatesInput>(
    'injective_spot_exchange_rpc.StreamOrderbookUpdateRequest',
    [[1, 'market_ids', 'string', 'repeated']],
  )

const StreamOrderbookUpdateResponse =
  /* @__PURE__ */ defineMessage<OrderbookUpdatesOutput>(
    'injective_spot_exchange_rpc.StreamOrderbookUpdateResponse',
    [[1, 'orderbook_level_updates', () => OrderbookLevelUpdates]],
  )

const StreamOrdersRequest = /* @__PURE__ */ defineMessage<OrdersInput>(
  'injective_spot_exchange_rpc.StreamOrdersRequest',
  ORDERS_FIELDS,
)

const StreamOrdersResponse = /* @__PURE__ */ defineMessage<OrderOutput>(
  'injective_spot_exchange_rpc.StreamOrdersResponse',
  [[1, 'order', () => SpotLimitOrder]],
)

const StreamTradesRequest = /* @__PURE__ */ defineMessage<TradesInput>(
  'injective_spot_exchange_rpc.StreamTradesRequest',
  TRADES_FIELDS,
)

const StreamTradesResponse = /* @__PURE__ */ defineMessage<TradeOutput>(
  'injective_spot_exchange_rpc.StreamTradesResponse',
  [[1, 'trade', () => SpotTrade]],
)

export const SpotService = /* @__PURE__ */ new ServiceType(
  'injective_spot_exchange_rpc.InjectiveSpotExchangeRPC',
  [
    { name: 'Market', I: MarketRequest, O: MarketResponse },
    { name: 'Markets', I: MarketsRequest, O: MarketsResponse },
    { name: 'OrderbookV2', I: OrderbookRequest, O: OrderbookResponse },
    { name: 'Orders', I: OrdersRequest, O: OrdersResponse },
    { name: 'Trades', I: TradesRequest, O: TradesResponse },
    {
      name: 'StreamOrderbookUpdate',
      serverStreaming: true,
      I: StreamOrderbookUpdateRequest,
      O: StreamOrderbookUpdateResponse,
    },
    {
      name: 'StreamOrders',
      serverStreaming: true,
      I: StreamOrdersRequest,
      O: StreamOrdersResponse,
    },
    {
      name: 'StreamTrades',
      serverStreaming: true,
      I: StreamTradesRequest,
      O: StreamTradesResponse,
    },
  ],
)

export const MARKET: IndexerMethod<MarketInput, MarketOutput> = {
  service: SpotService,
  index: 0,
}

export const MARKETS: IndexerMethod<MarketsInput, MarketsOutput> = {
  service: SpotService,
  index: 1,
}

export const ORDERBOOK: IndexerMethod<OrderbookInput, OrderbookOutput> = {
  service: SpotService,
  index: 2,
}

export const ORDERS: IndexerMethod<OrdersInput, OrdersOutput> = {
  service: SpotService,
  index: 3,
}

export const TRADES: IndexerMethod<TradesInput, TradesOutput> = {
  service: SpotService,
  index: 4,
}

export const STREAM_ORDERBOOK_UPDATE: IndexerMethod<
  OrderbookUpdatesInput,
  OrderbookUpdatesOutput
> = { service: SpotService, index: 5 }

export const STREAM_ORDERS: IndexerMethod<OrdersInput, OrderOutput> = {
  service: SpotService,
  index: 6,
}

export const STREAM_TRADES: IndexerMethod<TradesInput, TradeOutput> = {
  service: SpotService,
  index: 7,
}
