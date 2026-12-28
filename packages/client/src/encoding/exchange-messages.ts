import { OrderMask } from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/order_pb'
import {
  MsgDeposit,
  MsgWithdraw,
  MsgCancelSpotOrder,
  MsgExternalTransfer,
  MsgBatchUpdateOrders,
  MsgSubaccountTransfer,
  MsgCreateSpotLimitOrder,
  MsgCancelDerivativeOrder,
  MsgCreateSpotMarketOrder,
  MsgDecreasePositionMargin,
  MsgIncreasePositionMargin,
  MsgCreateDerivativeLimitOrder,
  MsgCreateDerivativeMarketOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { toV2DecWire, toV2DecProtoJson } from './trading.js'
import type { JsonValue, MessageType } from '@protobuf-ts/runtime'
import type { OrderData } from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import type {
  OrderInfo,
  SpotOrder,
  DerivativeOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/order_pb'
import type { OrderType } from './trading.js'
import type { Coin, EncodedMsg } from '../types/index.js'

const PROTO_PACKAGE = 'injective.exchange.v2.'
const AMINO_PREFIX = 'exchange/v2/'

const NO_EXPIRATION_BLOCK = 'it has no expiration block'
const HAS_DECIMALS = 'it has a decimal field'
const BATCH_FIELDS = 'its batch fields can not be typed in V1'

const LIMIT_ORDER_V1_FIELD_TYPES = {
  order_type: 'int32',
  expiration_block: 'int64',
} as const

const CANCEL_ORDER_V1_FIELD_TYPES = {
  order_mask: 'int32',
} as const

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

type DecFormat = (human: string) => string

type EncodeParams<Message extends object> = {
  readonly type: MessageType<Message>
  readonly toMessage: (toDec: DecFormat) => Message
  readonly eip712V1UnsupportedReason?: string
  readonly eip712V1FieldTypes?: Readonly<Record<string, string>>
}

const toJsonFields = (json: JsonValue): Record<string, unknown> =>
  json as Record<string, unknown>

const toDecProtoJson = (human: string): string =>
  toV2DecProtoJson(toV2DecWire(human))

const encodeExchangeMsg = <Message extends object>({
  type,
  toMessage,
  eip712V1FieldTypes,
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
    ...(eip712V1FieldTypes !== undefined && { eip712V1FieldTypes }),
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
): OrderInfo => ({
  cid,
  subaccountId,
  feeRecipient,
  price: toDec(price),
  quantity: toDec(quantity),
})

const toSpotOrder = (order: SpotOrderRequest, toDec: DecFormat): SpotOrder => ({
  marketId: order.marketId,
  orderInfo: toOrderInfo(order, toDec),
  orderType: order.orderType,
  // The proto JSON of an absent one is `null`, so always send it.
  triggerPrice: toDec(order.triggerPrice ?? '0'),
  expirationBlock: order.expirationBlock ?? 0n,
})

/**
 * The chain always declares the type of the expiration block, but leaves a zero
 * out of the value, so that nothing can be verified without one.
 */
const findLimitOrderV1UnsupportedReason = ({
  expirationBlock,
}: SpotOrderRequest): string | undefined =>
  expirationBlock ? undefined : NO_EXPIRATION_BLOCK

const toDerivativeOrder = (
  order: DerivativeOrderRequest,
  toDec: DecFormat,
): DerivativeOrder => ({
  ...toSpotOrder(order, toDec),
  margin: toDec(order.margin),
})

const toOrderData = ({
  marketId,
  subaccountId,
  cid = '',
  orderHash = '',
}: OrderToCancel): OrderData => ({
  cid,
  marketId,
  orderHash,
  subaccountId,
  orderMask: OrderMask.ANY,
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
    eip712V1FieldTypes: LIMIT_ORDER_V1_FIELD_TYPES,
    eip712V1UnsupportedReason: findLimitOrderV1UnsupportedReason(request.order),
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
    eip712V1UnsupportedReason: NO_EXPIRATION_BLOCK,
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
    eip712V1FieldTypes: CANCEL_ORDER_V1_FIELD_TYPES,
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
    eip712V1FieldTypes: LIMIT_ORDER_V1_FIELD_TYPES,
    eip712V1UnsupportedReason: findLimitOrderV1UnsupportedReason(request.order),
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
    eip712V1UnsupportedReason: NO_EXPIRATION_BLOCK,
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
    eip712V1FieldTypes: CANCEL_ORDER_V1_FIELD_TYPES,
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
        spotMarketIdsToCancelAll: [...spotMarketIdsToCancelAll],
        derivativeMarketIdsToCancelAll: [...derivativeMarketIdsToCancelAll],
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
    eip712V1UnsupportedReason: BATCH_FIELDS,
  })
}
