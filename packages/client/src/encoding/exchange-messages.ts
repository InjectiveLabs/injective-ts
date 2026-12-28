import { defineMessage } from './define-message.js'
import { toV2DecWire, ORDER_TYPE_NAMES, toV2DecProtoJson } from './trading.js'
import type { JsonValue, MessageType } from '@protobuf-ts/runtime'
import type { OrderType } from './trading.js'
import type { FieldKind } from './define-message.js'
import type { Coin, EncodedMsg } from '../types/index.js'

const PROTO_PACKAGE = 'injective.exchange.v2.'
const AMINO_PREFIX = 'exchange/v2/'

const ANY_ORDER_MASK = 1

const HAS_INTEGERS = 'it has integer fields'
const HAS_DECIMALS = 'it has a decimal field'

export type SubaccountFundsRequest = {
  readonly sender: string
  readonly subaccountId: string
  readonly amount: Coin
}

export type SubaccountTransferRequest = {
  readonly sender: string
  readonly sourceSubaccountId: string
  readonly destinationSubaccountId: string
  readonly amount: Coin
}

export type SpotOrderRequest = {
  readonly marketId: string
  readonly subaccountId: string
  readonly orderType: OrderType
  readonly price: string
  readonly quantity: string
  readonly feeRecipient?: string
  readonly cid?: string
  readonly triggerPrice?: string
  readonly expirationBlock?: bigint
}

export type DerivativeOrderRequest = SpotOrderRequest & {
  readonly margin: string
}

export type CreateSpotOrderRequest = {
  readonly sender: string
  readonly order: SpotOrderRequest
}

export type CreateDerivativeOrderRequest = {
  readonly sender: string
  readonly order: DerivativeOrderRequest
}

export type OrderToCancel = {
  readonly marketId: string
  readonly subaccountId: string
  readonly orderHash?: string
  readonly cid?: string
}

export type CancelOrderRequest = OrderToCancel & {
  readonly sender: string
}

export type PositionMarginRequest = {
  readonly sender: string
  readonly sourceSubaccountId: string
  readonly destinationSubaccountId: string
  readonly marketId: string
  readonly amount: string
}

export type BatchUpdateOrdersRequest = {
  readonly sender: string
  /**
   * Of the orders to cancel by market. Left out of the message without those,
   * because the chain rejects it.
   */
  readonly subaccountId?: string
  readonly spotMarketIdsToCancelAll?: readonly string[]
  readonly derivativeMarketIdsToCancelAll?: readonly string[]
  readonly spotOrdersToCancel?: readonly OrderToCancel[]
  readonly derivativeOrdersToCancel?: readonly OrderToCancel[]
  readonly spotOrdersToCreate?: readonly SpotOrderRequest[]
  readonly derivativeOrdersToCreate?: readonly DerivativeOrderRequest[]
  readonly spotMarketOrdersToCreate?: readonly SpotOrderRequest[]
  readonly derivativeMarketOrdersToCreate?: readonly DerivativeOrderRequest[]
}

type OrderInfoMessage = {
  readonly subaccountId: string
  readonly feeRecipient: string
  readonly price: string
  readonly quantity: string
  readonly cid: string
}

type SpotOrderMessage = {
  readonly marketId: string
  readonly orderInfo: OrderInfoMessage
  readonly orderType: OrderType
  readonly triggerPrice: string
  readonly expirationBlock: bigint
}

type DerivativeOrderMessage = SpotOrderMessage & { readonly margin: string }

type OrderDataMessage = {
  readonly marketId: string
  readonly subaccountId: string
  readonly orderHash: string
  readonly orderMask: number
  readonly cid: string
}

type CreateSpotOrderMessage = {
  readonly sender: string
  readonly order: SpotOrderMessage
}

type CreateDerivativeOrderMessage = {
  readonly sender: string
  readonly order: DerivativeOrderMessage
}

type CancelSpotOrderMessage = {
  readonly sender: string
  readonly marketId: string
  readonly subaccountId: string
  readonly orderHash: string
  readonly cid: string
}

type CancelDerivativeOrderMessage = CancelSpotOrderMessage & {
  readonly orderMask: number
}

type BatchUpdateOrdersMessage = {
  readonly sender: string
  readonly subaccountId: string
  readonly spotMarketIdsToCancelAll: readonly string[]
  readonly derivativeMarketIdsToCancelAll: readonly string[]
  readonly spotOrdersToCancel: readonly OrderDataMessage[]
  readonly derivativeOrdersToCancel: readonly OrderDataMessage[]
  readonly spotOrdersToCreate: readonly SpotOrderMessage[]
  readonly derivativeOrdersToCreate: readonly DerivativeOrderMessage[]
  readonly binaryOptionsOrdersToCancel: readonly OrderDataMessage[]
  readonly binaryOptionsMarketIdsToCancelAll: readonly string[]
  readonly binaryOptionsOrdersToCreate: readonly DerivativeOrderMessage[]
  readonly spotMarketOrdersToCreate: readonly SpotOrderMessage[]
  readonly derivativeMarketOrdersToCreate: readonly DerivativeOrderMessage[]
  readonly binaryOptionsMarketOrdersToCreate: readonly DerivativeOrderMessage[]
}

type DecFormat = (human: string) => string

type EncodeParams<Message extends object> = {
  readonly type: MessageType<Message>
  readonly toMessage: (toDec: DecFormat) => Message
  readonly eip712V1UnsupportedReason?: string
}

const ORDER_TYPE = {
  enumInfo: [`${PROTO_PACKAGE}OrderType`, ORDER_TYPE_NAMES],
} as const satisfies FieldKind

const CoinType = /* @__PURE__ */ defineMessage<Coin>(
  'cosmos.base.v1beta1.Coin',
  [
    [1, 'denom', 'string'],
    [2, 'amount', 'string'],
  ],
)

const OrderInfoType = /* @__PURE__ */ defineMessage<OrderInfoMessage>(
  'injective.exchange.v2.OrderInfo',
  [
    [1, 'subaccount_id', 'string'],
    [2, 'fee_recipient', 'string'],
    [3, 'price', 'string'],
    [4, 'quantity', 'string'],
    [5, 'cid', 'string'],
  ],
)

const SpotOrderType = /* @__PURE__ */ defineMessage<SpotOrderMessage>(
  'injective.exchange.v2.SpotOrder',
  [
    [1, 'market_id', 'string'],
    [2, 'order_info', () => OrderInfoType],
    [3, 'order_type', ORDER_TYPE],
    [4, 'trigger_price', 'string'],
    [5, 'expiration_block', 'int64'],
  ],
)

const DerivativeOrderType =
  /* @__PURE__ */ defineMessage<DerivativeOrderMessage>(
    'injective.exchange.v2.DerivativeOrder',
    [
      [1, 'market_id', 'string'],
      [2, 'order_info', () => OrderInfoType],
      [3, 'order_type', ORDER_TYPE],
      [4, 'margin', 'string'],
      [5, 'trigger_price', 'string'],
      [6, 'expiration_block', 'int64'],
    ],
  )

const OrderDataType = /* @__PURE__ */ defineMessage<OrderDataMessage>(
  'injective.exchange.v2.OrderData',
  [
    [1, 'market_id', 'string'],
    [2, 'subaccount_id', 'string'],
    [3, 'order_hash', 'string'],
    [4, 'order_mask', 'int32'],
    [5, 'cid', 'string'],
  ],
)

const MsgDeposit = /* @__PURE__ */ defineMessage<SubaccountFundsRequest>(
  'injective.exchange.v2.MsgDeposit',
  [
    [1, 'sender', 'string'],
    [2, 'subaccount_id', 'string'],
    [3, 'amount', () => CoinType],
  ],
)

const MsgWithdraw = /* @__PURE__ */ defineMessage<SubaccountFundsRequest>(
  'injective.exchange.v2.MsgWithdraw',
  [
    [1, 'sender', 'string'],
    [2, 'subaccount_id', 'string'],
    [3, 'amount', () => CoinType],
  ],
)

const MsgSubaccountTransfer =
  /* @__PURE__ */ defineMessage<SubaccountTransferRequest>(
    'injective.exchange.v2.MsgSubaccountTransfer',
    [
      [1, 'sender', 'string'],
      [2, 'source_subaccount_id', 'string'],
      [3, 'destination_subaccount_id', 'string'],
      [4, 'amount', () => CoinType],
    ],
  )

const MsgExternalTransfer =
  /* @__PURE__ */ defineMessage<SubaccountTransferRequest>(
    'injective.exchange.v2.MsgExternalTransfer',
    [
      [1, 'sender', 'string'],
      [2, 'source_subaccount_id', 'string'],
      [3, 'destination_subaccount_id', 'string'],
      [4, 'amount', () => CoinType],
    ],
  )

const MsgCreateSpotLimitOrder =
  /* @__PURE__ */ defineMessage<CreateSpotOrderMessage>(
    'injective.exchange.v2.MsgCreateSpotLimitOrder',
    [
      [1, 'sender', 'string'],
      [2, 'order', () => SpotOrderType],
    ],
  )

const MsgCreateSpotMarketOrder =
  /* @__PURE__ */ defineMessage<CreateSpotOrderMessage>(
    'injective.exchange.v2.MsgCreateSpotMarketOrder',
    [
      [1, 'sender', 'string'],
      [2, 'order', () => SpotOrderType],
    ],
  )

const MsgCreateDerivativeLimitOrder =
  /* @__PURE__ */ defineMessage<CreateDerivativeOrderMessage>(
    'injective.exchange.v2.MsgCreateDerivativeLimitOrder',
    [
      [1, 'sender', 'string'],
      [2, 'order', () => DerivativeOrderType],
    ],
  )

const MsgCreateDerivativeMarketOrder =
  /* @__PURE__ */ defineMessage<CreateDerivativeOrderMessage>(
    'injective.exchange.v2.MsgCreateDerivativeMarketOrder',
    [
      [1, 'sender', 'string'],
      [2, 'order', () => DerivativeOrderType],
    ],
  )

const MsgCancelSpotOrder =
  /* @__PURE__ */ defineMessage<CancelSpotOrderMessage>(
    'injective.exchange.v2.MsgCancelSpotOrder',
    [
      [1, 'sender', 'string'],
      [2, 'market_id', 'string'],
      [3, 'subaccount_id', 'string'],
      [4, 'order_hash', 'string'],
      [5, 'cid', 'string'],
    ],
  )

const MsgCancelDerivativeOrder =
  /* @__PURE__ */ defineMessage<CancelDerivativeOrderMessage>(
    'injective.exchange.v2.MsgCancelDerivativeOrder',
    [
      [1, 'sender', 'string'],
      [2, 'market_id', 'string'],
      [3, 'subaccount_id', 'string'],
      [4, 'order_hash', 'string'],
      [5, 'order_mask', 'int32'],
      [6, 'cid', 'string'],
    ],
  )

const MsgIncreasePositionMargin =
  /* @__PURE__ */ defineMessage<PositionMarginRequest>(
    'injective.exchange.v2.MsgIncreasePositionMargin',
    [
      [1, 'sender', 'string'],
      [2, 'source_subaccount_id', 'string'],
      [3, 'destination_subaccount_id', 'string'],
      [4, 'market_id', 'string'],
      [5, 'amount', 'string'],
    ],
  )

const MsgDecreasePositionMargin =
  /* @__PURE__ */ defineMessage<PositionMarginRequest>(
    'injective.exchange.v2.MsgDecreasePositionMargin',
    [
      [1, 'sender', 'string'],
      [2, 'source_subaccount_id', 'string'],
      [3, 'destination_subaccount_id', 'string'],
      [4, 'market_id', 'string'],
      [5, 'amount', 'string'],
    ],
  )

const MsgBatchUpdateOrders =
  /* @__PURE__ */ defineMessage<BatchUpdateOrdersMessage>(
    'injective.exchange.v2.MsgBatchUpdateOrders',
    [
      [1, 'sender', 'string'],
      [2, 'subaccount_id', 'string'],
      [3, 'spot_market_ids_to_cancel_all', 'string', 'repeated'],
      [4, 'derivative_market_ids_to_cancel_all', 'string', 'repeated'],
      [5, 'spot_orders_to_cancel', () => OrderDataType, 'repeated'],
      [6, 'derivative_orders_to_cancel', () => OrderDataType, 'repeated'],
      [7, 'spot_orders_to_create', () => SpotOrderType, 'repeated'],
      [8, 'derivative_orders_to_create', () => DerivativeOrderType, 'repeated'],
      [9, 'binary_options_orders_to_cancel', () => OrderDataType, 'repeated'],
      [10, 'binary_options_market_ids_to_cancel_all', 'string', 'repeated'],
      [
        11,
        'binary_options_orders_to_create',
        () => DerivativeOrderType,
        'repeated',
      ],
      [12, 'spot_market_orders_to_create', () => SpotOrderType, 'repeated'],
      [
        13,
        'derivative_market_orders_to_create',
        () => DerivativeOrderType,
        'repeated',
      ],
      [
        14,
        'binary_options_market_orders_to_create',
        () => DerivativeOrderType,
        'repeated',
      ],
    ],
  )

const toJsonFields = (json: JsonValue): Record<string, unknown> =>
  json as Record<string, unknown>

const toDecProtoJson = (human: string): string =>
  toV2DecProtoJson(toV2DecWire(human))

const encodeExchangeMsg = <Message extends object>({
  type,
  toMessage,
  eip712V1UnsupportedReason,
}: EncodeParams<Message>): EncodedMsg => {
  const typeUrl = `/${type.typeName}`

  return {
    typeUrl,
    value: type.toBinary(toMessage(toV2DecWire)),
    toProtoJson: () => ({
      '@type': typeUrl,
      ...toJsonFields(
        type.toJson(toMessage(toDecProtoJson), {
          useProtoFieldName: true,
          emitDefaultValues: true,
        }),
      ),
    }),
    toAmino: () => ({
      type: type.typeName.replace(PROTO_PACKAGE, AMINO_PREFIX),
      value: toJsonFields(
        type.toJson(toMessage(toV2DecWire), {
          enumAsInteger: true,
          useProtoFieldName: true,
        }),
      ),
    }),
    ...(eip712V1UnsupportedReason !== undefined && {
      eip712V1UnsupportedReason,
    }),
  }
}

const toOrderInfo = (
  {
    price,
    quantity,
    subaccountId,
    cid = '',
    feeRecipient = '',
  }: SpotOrderRequest,
  toDec: DecFormat,
): OrderInfoMessage => ({
  cid,
  subaccountId,
  feeRecipient,
  price: toDec(price),
  quantity: toDec(quantity),
})

const toSpotOrder = (
  order: SpotOrderRequest,
  toDec: DecFormat,
): SpotOrderMessage => ({
  marketId: order.marketId,
  orderInfo: toOrderInfo(order, toDec),
  orderType: order.orderType,
  // The proto JSON of an absent one is `null`, so always send it.
  triggerPrice: toDec(order.triggerPrice ?? '0'),
  expirationBlock: order.expirationBlock ?? 0n,
})

const toDerivativeOrder = (
  order: DerivativeOrderRequest,
  toDec: DecFormat,
): DerivativeOrderMessage => ({
  ...toSpotOrder(order, toDec),
  margin: toDec(order.margin),
})

const toOrderData = ({
  marketId,
  subaccountId,
  cid = '',
  orderHash = '',
}: OrderToCancel): OrderDataMessage => ({
  cid,
  marketId,
  orderHash,
  subaccountId,
  orderMask: ANY_ORDER_MASK,
})

export const encodeDeposit = (request: SubaccountFundsRequest): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgDeposit,
    toMessage: () => request,
  })

export const encodeWithdraw = (request: SubaccountFundsRequest): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgWithdraw,
    toMessage: () => request,
  })

export const encodeSubaccountTransfer = (
  request: SubaccountTransferRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgSubaccountTransfer,
    toMessage: () => request,
  })

export const encodeExternalTransfer = (
  request: SubaccountTransferRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgExternalTransfer,
    toMessage: () => request,
  })

export const encodeCreateSpotLimitOrder = (
  request: CreateSpotOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCreateSpotLimitOrder,
    toMessage: (toDec) => ({
      sender: request.sender,
      order: toSpotOrder(request.order, toDec),
    }),
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })

export const encodeCreateSpotMarketOrder = (
  request: CreateSpotOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCreateSpotMarketOrder,
    toMessage: (toDec) => ({
      sender: request.sender,
      order: toSpotOrder(request.order, toDec),
    }),
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })

export const encodeCancelSpotOrder = (
  request: CancelOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCancelSpotOrder,
    toMessage: () => ({
      sender: request.sender,
      ...toOrderData(request),
    }),
  })

export const encodeCreateDerivativeLimitOrder = (
  request: CreateDerivativeOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCreateDerivativeLimitOrder,
    toMessage: (toDec) => ({
      sender: request.sender,
      order: toDerivativeOrder(request.order, toDec),
    }),
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })

export const encodeCreateDerivativeMarketOrder = (
  request: CreateDerivativeOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCreateDerivativeMarketOrder,
    toMessage: (toDec) => ({
      sender: request.sender,
      order: toDerivativeOrder(request.order, toDec),
    }),
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })

export const encodeCancelDerivativeOrder = (
  request: CancelOrderRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgCancelDerivativeOrder,
    toMessage: () => ({
      sender: request.sender,
      ...toOrderData(request),
    }),
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })

export const encodeIncreasePositionMargin = (
  request: PositionMarginRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgIncreasePositionMargin,
    toMessage: (toDec) => ({ ...request, amount: toDec(request.amount) }),
    eip712V1UnsupportedReason: HAS_DECIMALS,
  })

export const encodeDecreasePositionMargin = (
  request: PositionMarginRequest,
): EncodedMsg =>
  encodeExchangeMsg({
    type: MsgDecreasePositionMargin,
    toMessage: (toDec) => ({ ...request, amount: toDec(request.amount) }),
    eip712V1UnsupportedReason: HAS_DECIMALS,
  })

export const encodeBatchUpdateOrders = ({
  sender,
  subaccountId = '',
  spotMarketIdsToCancelAll = [],
  derivativeMarketIdsToCancelAll = [],
  spotOrdersToCancel = [],
  derivativeOrdersToCancel = [],
  spotOrdersToCreate = [],
  derivativeOrdersToCreate = [],
  spotMarketOrdersToCreate = [],
  derivativeMarketOrdersToCreate = [],
}: BatchUpdateOrdersRequest): EncodedMsg => {
  const hasCancelAll =
    spotMarketIdsToCancelAll.length > 0 ||
    derivativeMarketIdsToCancelAll.length > 0

  return encodeExchangeMsg({
    type: MsgBatchUpdateOrders,
    toMessage: (toDec) => {
      const toSpotOrders = (orders: readonly SpotOrderRequest[]) =>
        orders.map((order) => toSpotOrder(order, toDec))
      const toDerivativeOrders = (orders: readonly DerivativeOrderRequest[]) =>
        orders.map((order) => toDerivativeOrder(order, toDec))

      return {
        sender,
        subaccountId: hasCancelAll ? subaccountId : '',
        spotMarketIdsToCancelAll,
        derivativeMarketIdsToCancelAll,
        spotOrdersToCancel: spotOrdersToCancel.map(toOrderData),
        derivativeOrdersToCancel: derivativeOrdersToCancel.map(toOrderData),
        spotOrdersToCreate: toSpotOrders(spotOrdersToCreate),
        derivativeOrdersToCreate: toDerivativeOrders(derivativeOrdersToCreate),
        binaryOptionsOrdersToCancel: [],
        binaryOptionsMarketIdsToCancelAll: [],
        binaryOptionsOrdersToCreate: [],
        spotMarketOrdersToCreate: toSpotOrders(spotMarketOrdersToCreate),
        derivativeMarketOrdersToCreate: toDerivativeOrders(
          derivativeMarketOrdersToCreate,
        ),
        binaryOptionsMarketOrdersToCreate: [],
      }
    },
    eip712V1UnsupportedReason: HAS_INTEGERS,
  })
}
