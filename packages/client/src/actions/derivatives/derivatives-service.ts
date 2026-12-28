import { ServiceType } from '@protobuf-ts/runtime-rpc'
import { defineMessage as defineProtoMessage } from '../../encoding/define-message.js'
import type { MessageType } from '@protobuf-ts/runtime'
import type { IndexerMethod } from '../trading/callIndexer.js'
import type { FieldEntry } from '../../encoding/define-message.js'

export type WireTokenMeta = {
  readonly decimals: number
}

export type WirePerpetualInfo = {
  readonly hourlyFundingRateCap: string
  readonly hourlyInterestRate: string
  readonly nextFundingTimestamp: bigint
  readonly fundingInterval: bigint
}

export type WirePerpetualFunding = {
  readonly cumulativeFunding: string
  readonly lastFundingRate: string
}

export type WireExpiryInfo = {
  readonly expirationTimestamp: bigint
  readonly settlementPrice: string
}

export type WireMarket = {
  readonly marketId: string
  readonly marketStatus: string
  readonly ticker: string
  readonly oracleBase: string
  readonly oracleQuote: string
  readonly oracleType: string
  readonly initialMarginRatio: string
  readonly maintenanceMarginRatio: string
  readonly quoteDenom: string
  readonly quoteTokenMeta?: WireTokenMeta
  readonly makerFeeRate: string
  readonly takerFeeRate: string
  readonly isPerpetual: boolean
  readonly minPriceTickSize: string
  readonly minQuantityTickSize: string
  readonly perpetualMarketInfo?: WirePerpetualInfo
  readonly perpetualMarketFunding?: WirePerpetualFunding
  readonly expiryFuturesMarketInfo?: WireExpiryInfo
  readonly minNotional: string
}

export type WirePriceLevel = {
  readonly price: string
  readonly quantity: string
  readonly timestamp: bigint
}

export type WirePriceLevelUpdate = WirePriceLevel & {
  readonly isActive: boolean
}

export type WireOrderbook = {
  readonly buys: readonly WirePriceLevel[]
  readonly sells: readonly WirePriceLevel[]
  readonly sequence: bigint
}

export type WireOrderbookUpdate = {
  readonly sequence: bigint
  readonly buys: readonly WirePriceLevelUpdate[]
  readonly sells: readonly WirePriceLevelUpdate[]
}

export type WireOrder = {
  readonly orderHash: string
  readonly orderSide: string
  readonly marketId: string
  readonly subaccountId: string
  readonly isReduceOnly: boolean
  readonly margin: string
  readonly price: string
  readonly quantity: string
  readonly unfilledQuantity: string
  readonly triggerPrice: string
  readonly feeRecipient: string
  readonly state: string
  readonly createdAt: bigint
  readonly updatedAt: bigint
  readonly orderType: string
  readonly isConditional: boolean
  readonly placedOrderHash: string
  readonly txHash: string
  readonly cid: string
}

export type WirePosition = {
  readonly ticker: string
  readonly marketId: string
  readonly subaccountId: string
  readonly direction: string
  readonly quantity: string
  readonly entryPrice: string
  readonly margin: string
  readonly liquidationPrice: string
  readonly markPrice: string
  readonly updatedAt: bigint
}

export type WirePositionDelta = {
  readonly tradeDirection: string
  readonly executionPrice: string
  readonly executionQuantity: string
  readonly executionMargin: string
}

export type WireTrade = {
  readonly orderHash: string
  readonly subaccountId: string
  readonly marketId: string
  readonly tradeExecutionType: string
  readonly isLiquidation: boolean
  readonly positionDelta?: WirePositionDelta
  readonly payout: string
  readonly fee: string
  readonly executedAt: bigint
  readonly feeRecipient: string
  readonly tradeId: string
  readonly executionSide: string
  readonly cid: string
  readonly pnl: string
}

export type WireFundingRate = {
  readonly marketId: string
  readonly rate: string
  readonly timestamp: bigint
}

type MarketsRequest = {
  readonly marketStatus: string
  readonly quoteDenom: string
}

type MarketsResponse = { readonly markets: readonly WireMarket[] }

type MarketRequest = { readonly marketId: string }

type MarketResponse = { readonly market?: WireMarket }

type OrderbookRequest = { readonly marketId: string; readonly depth: number }

type OrderbookResponse = { readonly orderbook?: WireOrderbook }

type OrderbookUpdatesRequest = { readonly marketIds: readonly string[] }

type OrderbookUpdatesResponse = {
  readonly orderbookLevelUpdates?: WireOrderbookUpdate
}

type OrdersRequest = {
  readonly orderSide: string
  readonly subaccountId: string
  readonly skip: bigint
  readonly limit: number
  readonly marketIds: readonly string[]
  readonly isConditional: 'true' | 'false' | ''
  readonly orderType: string
  readonly includeInactive: boolean
  readonly cid: string
}

type OrdersResponse = { readonly orders: readonly WireOrder[] }

type PositionsRequest = {
  readonly subaccountId: string
  readonly skip: bigint
  readonly limit: number
  readonly marketIds: readonly string[]
  readonly direction: string
}

type PositionsResponse = { readonly positions: readonly WirePosition[] }

type FundingRatesRequest = {
  readonly marketId: string
  readonly skip: bigint
  readonly limit: number
}

type FundingRatesResponse = {
  readonly fundingRates: readonly WireFundingRate[]
}

type PositionUpdatesRequest = {
  readonly subaccountId: string
  readonly marketIds: readonly string[]
  readonly accountAddress: string
}

type PositionUpdatesResponse = {
  readonly position?: WirePosition
  readonly operationType: string
}

type OrderUpdatesRequest = {
  readonly marketId: string
  readonly orderSide: string
  readonly subaccountId: string
}

type OrderUpdatesResponse = { readonly order?: WireOrder }

type TradesRequest = {
  readonly executionSide: string
  readonly direction: string
  readonly skip: bigint
  readonly limit: number
  readonly marketIds: readonly string[]
  readonly subaccountIds: readonly string[]
  readonly accountAddress: string
  readonly cid: string
}

type TradesResponse = { readonly trades: readonly WireTrade[] }

const PROTO_PACKAGE = 'injective_derivative_exchange_rpc.'

const defineMessage = <Message extends object>(
  name: string,
  entries: readonly FieldEntry[],
): MessageType<Message> =>
  defineProtoMessage<Message>(`${PROTO_PACKAGE}${name}`, entries)

const TokenMeta = /* @__PURE__ */ defineMessage<WireTokenMeta>('TokenMeta', [
  [5, 'decimals', 'sint32'],
])

const PerpetualMarketInfo = /* @__PURE__ */ defineMessage<WirePerpetualInfo>(
  'PerpetualMarketInfo',
  [
    [1, 'hourly_funding_rate_cap', 'string'],
    [2, 'hourly_interest_rate', 'string'],
    [3, 'next_funding_timestamp', 'sint64'],
    [4, 'funding_interval', 'sint64'],
  ],
)

const PerpetualMarketFunding =
  /* @__PURE__ */ defineMessage<WirePerpetualFunding>(
    'PerpetualMarketFunding',
    [
      [1, 'cumulative_funding', 'string'],
      [4, 'last_funding_rate', 'string'],
    ],
  )

const ExpiryFuturesMarketInfo = /* @__PURE__ */ defineMessage<WireExpiryInfo>(
  'ExpiryFuturesMarketInfo',
  [
    [1, 'expiration_timestamp', 'sint64'],
    [2, 'settlement_price', 'string'],
  ],
)

const DerivativeMarketInfo = /* @__PURE__ */ defineMessage<WireMarket>(
  'DerivativeMarketInfo',
  [
    [1, 'market_id', 'string'],
    [2, 'market_status', 'string'],
    [3, 'ticker', 'string'],
    [4, 'oracle_base', 'string'],
    [5, 'oracle_quote', 'string'],
    [6, 'oracle_type', 'string'],
    [8, 'initial_margin_ratio', 'string'],
    [9, 'maintenance_margin_ratio', 'string'],
    [10, 'quote_denom', 'string'],
    [11, 'quote_token_meta', () => TokenMeta],
    [12, 'maker_fee_rate', 'string'],
    [13, 'taker_fee_rate', 'string'],
    [15, 'is_perpetual', 'bool'],
    [16, 'min_price_tick_size', 'string'],
    [17, 'min_quantity_tick_size', 'string'],
    [18, 'perpetual_market_info', () => PerpetualMarketInfo],
    [19, 'perpetual_market_funding', () => PerpetualMarketFunding],
    [20, 'expiry_futures_market_info', () => ExpiryFuturesMarketInfo],
    [21, 'min_notional', 'string'],
  ],
)

const PriceLevel = /* @__PURE__ */ defineMessage<WirePriceLevel>('PriceLevel', [
  [1, 'price', 'string'],
  [2, 'quantity', 'string'],
  [3, 'timestamp', 'sint64'],
])

const PriceLevelUpdate = /* @__PURE__ */ defineMessage<WirePriceLevelUpdate>(
  'PriceLevelUpdate',
  [
    [1, 'price', 'string'],
    [2, 'quantity', 'string'],
    [3, 'is_active', 'bool'],
    [4, 'timestamp', 'sint64'],
  ],
)

const DerivativeLimitOrderbook = /* @__PURE__ */ defineMessage<WireOrderbook>(
  'DerivativeLimitOrderbookV2',
  [
    [1, 'buys', () => PriceLevel, 'repeated'],
    [2, 'sells', () => PriceLevel, 'repeated'],
    [3, 'sequence', 'uint64'],
  ],
)

const OrderbookLevelUpdates =
  /* @__PURE__ */ defineMessage<WireOrderbookUpdate>('OrderbookLevelUpdates', [
    [2, 'sequence', 'uint64'],
    [3, 'buys', () => PriceLevelUpdate, 'repeated'],
    [4, 'sells', () => PriceLevelUpdate, 'repeated'],
  ])

const DerivativeLimitOrder = /* @__PURE__ */ defineMessage<WireOrder>(
  'DerivativeLimitOrder',
  [
    [1, 'order_hash', 'string'],
    [2, 'order_side', 'string'],
    [3, 'market_id', 'string'],
    [4, 'subaccount_id', 'string'],
    [5, 'is_reduce_only', 'bool'],
    [6, 'margin', 'string'],
    [7, 'price', 'string'],
    [8, 'quantity', 'string'],
    [9, 'unfilled_quantity', 'string'],
    [10, 'trigger_price', 'string'],
    [11, 'fee_recipient', 'string'],
    [12, 'state', 'string'],
    [13, 'created_at', 'sint64'],
    [14, 'updated_at', 'sint64'],
    [16, 'order_type', 'string'],
    [17, 'is_conditional', 'bool'],
    [19, 'placed_order_hash', 'string'],
    [21, 'tx_hash', 'string'],
    [22, 'cid', 'string'],
  ],
)

const DerivativePosition = /* @__PURE__ */ defineMessage<WirePosition>(
  'DerivativePositionV2',
  [
    [1, 'ticker', 'string'],
    [2, 'market_id', 'string'],
    [3, 'subaccount_id', 'string'],
    [4, 'direction', 'string'],
    [5, 'quantity', 'string'],
    [6, 'entry_price', 'string'],
    [7, 'margin', 'string'],
    [8, 'liquidation_price', 'string'],
    [9, 'mark_price', 'string'],
    [11, 'updated_at', 'sint64'],
  ],
)

const PositionDelta = /* @__PURE__ */ defineMessage<WirePositionDelta>(
  'PositionDelta',
  [
    [1, 'trade_direction', 'string'],
    [2, 'execution_price', 'string'],
    [3, 'execution_quantity', 'string'],
    [4, 'execution_margin', 'string'],
  ],
)

const DerivativeTrade = /* @__PURE__ */ defineMessage<WireTrade>(
  'DerivativeTrade',
  [
    [1, 'order_hash', 'string'],
    [2, 'subaccount_id', 'string'],
    [3, 'market_id', 'string'],
    [4, 'trade_execution_type', 'string'],
    [5, 'is_liquidation', 'bool'],
    [6, 'position_delta', () => PositionDelta],
    [7, 'payout', 'string'],
    [8, 'fee', 'string'],
    [9, 'executed_at', 'sint64'],
    [10, 'fee_recipient', 'string'],
    [11, 'trade_id', 'string'],
    [12, 'execution_side', 'string'],
    [13, 'cid', 'string'],
    [14, 'pnl', 'string'],
  ],
)

const FundingRate = /* @__PURE__ */ defineMessage<WireFundingRate>(
  'FundingRate',
  [
    [1, 'market_id', 'string'],
    [2, 'rate', 'string'],
    [3, 'timestamp', 'sint64'],
  ],
)

const createMethods = () => [
  {
    name: 'Markets',
    I: defineMessage<MarketsRequest>('MarketsRequest', [
      [1, 'market_status', 'string'],
      [2, 'quote_denom', 'string'],
    ]),
    O: defineMessage<MarketsResponse>('MarketsResponse', [
      [1, 'markets', () => DerivativeMarketInfo, 'repeated'],
    ]),
  },
  {
    name: 'Market',
    I: defineMessage<MarketRequest>('MarketRequest', [
      [1, 'market_id', 'string'],
    ]),
    O: defineMessage<MarketResponse>('MarketResponse', [
      [1, 'market', () => DerivativeMarketInfo],
    ]),
  },
  {
    name: 'OrderbookV2',
    I: defineMessage<OrderbookRequest>('OrderbookV2Request', [
      [1, 'market_id', 'string'],
      [2, 'depth', 'sint32'],
    ]),
    O: defineMessage<OrderbookResponse>('OrderbookV2Response', [
      [1, 'orderbook', () => DerivativeLimitOrderbook],
    ]),
  },
  {
    name: 'Orders',
    I: defineMessage<OrdersRequest>('OrdersRequest', [
      [2, 'order_side', 'string'],
      [3, 'subaccount_id', 'string'],
      [4, 'skip', 'uint64'],
      [5, 'limit', 'sint32'],
      [8, 'market_ids', 'string', 'repeated'],
      [9, 'is_conditional', 'string'],
      [10, 'order_type', 'string'],
      [11, 'include_inactive', 'bool'],
      [14, 'cid', 'string'],
    ]),
    O: defineMessage<OrdersResponse>('OrdersResponse', [
      [1, 'orders', () => DerivativeLimitOrder, 'repeated'],
    ]),
  },
  {
    name: 'PositionsV2',
    I: defineMessage<PositionsRequest>('PositionsV2Request', [
      [1, 'subaccount_id', 'string'],
      [3, 'skip', 'uint64'],
      [4, 'limit', 'sint32'],
      [7, 'market_ids', 'string', 'repeated'],
      [8, 'direction', 'string'],
    ]),
    O: defineMessage<PositionsResponse>('PositionsV2Response', [
      [1, 'positions', () => DerivativePosition, 'repeated'],
    ]),
  },
  {
    name: 'FundingRates',
    I: defineMessage<FundingRatesRequest>('FundingRatesRequest', [
      [1, 'market_id', 'string'],
      [2, 'skip', 'uint64'],
      [3, 'limit', 'sint32'],
    ]),
    O: defineMessage<FundingRatesResponse>('FundingRatesResponse', [
      [1, 'funding_rates', () => FundingRate, 'repeated'],
    ]),
  },
  {
    name: 'Trades',
    I: defineMessage<TradesRequest>('TradesRequest', [
      [2, 'execution_side', 'string'],
      [3, 'direction', 'string'],
      [5, 'skip', 'uint64'],
      [6, 'limit', 'sint32'],
      [9, 'market_ids', 'string', 'repeated'],
      [10, 'subaccount_ids', 'string', 'repeated'],
      [13, 'account_address', 'string'],
      [14, 'cid', 'string'],
    ]),
    O: defineMessage<TradesResponse>('TradesResponse', [
      [1, 'trades', () => DerivativeTrade, 'repeated'],
    ]),
  },
  {
    name: 'StreamOrderbookUpdate',
    serverStreaming: true,
    I: defineMessage<OrderbookUpdatesRequest>('StreamOrderbookUpdateRequest', [
      [1, 'market_ids', 'string', 'repeated'],
    ]),
    O: defineMessage<OrderbookUpdatesResponse>(
      'StreamOrderbookUpdateResponse',
      [[1, 'orderbook_level_updates', () => OrderbookLevelUpdates]],
    ),
  },
  {
    name: 'StreamPositionsV2',
    serverStreaming: true,
    I: defineMessage<PositionUpdatesRequest>('StreamPositionsV2Request', [
      [1, 'subaccount_id', 'string'],
      [3, 'market_ids', 'string', 'repeated'],
      [5, 'account_address', 'string'],
    ]),
    O: defineMessage<PositionUpdatesResponse>('StreamPositionsV2Response', [
      [1, 'position', () => DerivativePosition],
      [3, 'operation_type', 'string'],
    ]),
  },
  {
    name: 'StreamOrders',
    serverStreaming: true,
    // It has `market_ids` too, but the server ignores them.
    I: defineMessage<OrderUpdatesRequest>('StreamOrdersRequest', [
      [1, 'market_id', 'string'],
      [2, 'order_side', 'string'],
      [3, 'subaccount_id', 'string'],
    ]),
    O: defineMessage<OrderUpdatesResponse>('StreamOrdersResponse', [
      [1, 'order', () => DerivativeLimitOrder],
    ]),
  },
]

export const DerivativesService = /* @__PURE__ */ new ServiceType(
  'injective_derivative_exchange_rpc.InjectiveDerivativeExchangeRPC',
  /* @__PURE__ */ createMethods(),
)

export const MARKETS: IndexerMethod<MarketsRequest, MarketsResponse> = {
  service: DerivativesService,
  index: 0,
}

export const MARKET: IndexerMethod<MarketRequest, MarketResponse> = {
  service: DerivativesService,
  index: 1,
}

export const ORDERBOOK: IndexerMethod<OrderbookRequest, OrderbookResponse> = {
  service: DerivativesService,
  index: 2,
}

export const ORDERS: IndexerMethod<OrdersRequest, OrdersResponse> = {
  service: DerivativesService,
  index: 3,
}

export const POSITIONS: IndexerMethod<PositionsRequest, PositionsResponse> = {
  service: DerivativesService,
  index: 4,
}

export const FUNDING_RATES: IndexerMethod<
  FundingRatesRequest,
  FundingRatesResponse
> = { service: DerivativesService, index: 5 }

export const TRADES: IndexerMethod<TradesRequest, TradesResponse> = {
  service: DerivativesService,
  index: 6,
}

export const ORDERBOOK_UPDATES: IndexerMethod<
  OrderbookUpdatesRequest,
  OrderbookUpdatesResponse
> = { service: DerivativesService, index: 7 }

export const POSITION_UPDATES: IndexerMethod<
  PositionUpdatesRequest,
  PositionUpdatesResponse
> = { service: DerivativesService, index: 8 }

export const ORDER_UPDATES: IndexerMethod<
  OrderUpdatesRequest,
  OrderUpdatesResponse
> = { service: DerivativesService, index: 9 }
