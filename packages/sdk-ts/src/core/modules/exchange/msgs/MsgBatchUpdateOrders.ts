import { toChainFormat } from '@injectivelabs/utils'
import * as InjectiveExchangeV1Beta1TxPb from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v1beta1/tx_pb'
import * as InjectiveExchangeV1Beta1ExchangePb from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v1beta1/exchange_pb'
import { MsgBase } from '../../MsgBase.js'
import { toAminoJson } from '../../../tx/amino/toAminoJson.js'
import { objectKeysToEip712Types } from '../../../tx/eip712/maps.js'
import { assertNoBinaryOptionsOrders } from './utils/binaryOptions.js'

type SnakeCaseKeys<T extends Record<string, any> | readonly any[]> = T

interface SpotOrderToCreate {
  orderType: InjectiveExchangeV1Beta1ExchangePb.OrderType
  triggerPrice?: string
  marketId: string
  feeRecipient: string
  price: string
  quantity: string
  cid?: string
}

interface DerivativeOrderToCreate {
  orderType: InjectiveExchangeV1Beta1ExchangePb.OrderType
  triggerPrice?: string
  feeRecipient: string
  marketId: string
  price: string
  margin: string
  quantity: string
  cid?: string
}

export declare namespace MsgBatchUpdateOrders {
  export interface Params {
    subaccountId: string
    spotMarketIdsToCancelAll?: string[]
    derivativeMarketIdsToCancelAll?: string[]
    spotOrdersToCancel?: {
      marketId: string
      subaccountId: string
      orderHash?: string
      cid?: string
    }[]
    derivativeOrdersToCancel?: {
      marketId: string
      subaccountId: string
      orderHash?: string
      cid?: string
    }[]
    spotOrdersToCreate?: SpotOrderToCreate[]
    derivativeOrdersToCreate?: DerivativeOrderToCreate[]
    injectiveAddress: string
  }

  export type Proto = InjectiveExchangeV1Beta1TxPb.MsgBatchUpdateOrders
}

const createSpotOrder = (
  args: SpotOrderToCreate & { subaccountId: string },
) => {
  const orderInfo = InjectiveExchangeV1Beta1ExchangePb.OrderInfo.create({
    subaccountId: args.subaccountId,
    feeRecipient: args.feeRecipient,
    price: args.price,
    quantity: args.quantity,
    cid: args.cid,
  })

  const order = InjectiveExchangeV1Beta1ExchangePb.SpotOrder.create({
    marketId: args.marketId,
    orderType: args.orderType,
    orderInfo: orderInfo,
    triggerPrice: args.triggerPrice,
  })

  return order
}

const createDerivativeOrder = (
  args: DerivativeOrderToCreate & { subaccountId: string },
) => {
  const orderInfo = InjectiveExchangeV1Beta1ExchangePb.OrderInfo.create({
    subaccountId: args.subaccountId,
    feeRecipient: args.feeRecipient,
    price: args.price,
    quantity: args.quantity,
    cid: args.cid,
  })

  const order = InjectiveExchangeV1Beta1ExchangePb.DerivativeOrder.create({
    marketId: args.marketId,
    orderType: args.orderType,
    orderInfo: orderInfo,
    margin: args.margin,
    triggerPrice: args.triggerPrice,
  })

  return order
}

const createMsgAndCancelOrders = (params: MsgBatchUpdateOrders.Params) => {
  assertNoBinaryOptionsOrders(params)

  const hasCancelAll =
    (params.spotMarketIdsToCancelAll &&
      params.spotMarketIdsToCancelAll.length > 0) ||
    (params.derivativeMarketIdsToCancelAll &&
      params.derivativeMarketIdsToCancelAll.length > 0)

  const message = InjectiveExchangeV1Beta1TxPb.MsgBatchUpdateOrders.create({
    sender: params.injectiveAddress,
    ...(hasCancelAll && { subaccountId: params.subaccountId }),
  })

  if (
    params.spotMarketIdsToCancelAll &&
    params.spotMarketIdsToCancelAll.length > 0
  ) {
    message.spotMarketIdsToCancelAll = params.spotMarketIdsToCancelAll
  }

  if (
    params.derivativeMarketIdsToCancelAll &&
    params.derivativeMarketIdsToCancelAll.length > 0
  ) {
    message.derivativeMarketIdsToCancelAll =
      params.derivativeMarketIdsToCancelAll
  }

  if (params.spotOrdersToCancel) {
    message.spotOrdersToCancel = params.spotOrdersToCancel.map(
      ({ marketId, subaccountId, orderHash, cid }) => {
        return InjectiveExchangeV1Beta1TxPb.OrderData.create({
          marketId,
          subaccountId,
          orderHash,
          cid,
        })
      },
    )
  }

  if (params.derivativeOrdersToCancel) {
    message.derivativeOrdersToCancel = params.derivativeOrdersToCancel.map(
      ({ marketId, subaccountId, orderHash, cid }) => {
        return InjectiveExchangeV1Beta1TxPb.OrderData.create({
          marketId,
          subaccountId,
          orderHash,
          cid,
        })
      },
    )
  }

  return message
}

/**
 * @category Messages
 */
export default class MsgBatchUpdateOrders extends MsgBase<
  MsgBatchUpdateOrders.Params,
  MsgBatchUpdateOrders.Proto
> {
  static fromJSON(params: MsgBatchUpdateOrders.Params): MsgBatchUpdateOrders {
    return new MsgBatchUpdateOrders(params)
  }

  public toProto() {
    const { params } = this

    const message = createMsgAndCancelOrders(params)

    if (params.spotOrdersToCreate) {
      message.spotOrdersToCreate = params.spotOrdersToCreate.map((args) => {
        const paramsFromArgs = {
          ...args,
          price: toChainFormat(args.price).toFixed(),
          triggerPrice: toChainFormat(args.triggerPrice || 0).toFixed(),
          quantity: toChainFormat(args.quantity).toFixed(),
        }

        return createSpotOrder({
          ...args,
          ...paramsFromArgs,
          subaccountId: params.subaccountId,
        })
      })
    }

    if (params.derivativeOrdersToCreate) {
      message.derivativeOrdersToCreate = params.derivativeOrdersToCreate.map(
        (args) => {
          const paramsFromArgs = {
            ...args,
            price: toChainFormat(args.price).toFixed(),
            margin: toChainFormat(args.margin).toFixed(),
            triggerPrice: toChainFormat(args.triggerPrice || 0).toFixed(),
            quantity: toChainFormat(args.quantity).toFixed(),
          }

          return createDerivativeOrder({
            ...args,
            ...paramsFromArgs,
            subaccountId: params.subaccountId,
          })
        },
      )
    }

    return message
  }

  public toData() {
    const proto = this.toProto()

    return {
      '@type': '/injective.exchange.v1beta1.MsgBatchUpdateOrders',
      ...proto,
    }
  }

  public toAmino() {
    const { params } = this

    const message = createMsgAndCancelOrders(params)

    if (params.spotOrdersToCreate) {
      message.spotOrdersToCreate = params.spotOrdersToCreate.map((args) => {
        const paramsFromArgs = {
          ...args,
          price: args.price,
          triggerPrice: args.triggerPrice || '0',
          quantity: args.quantity,
        }

        return createSpotOrder({
          ...args,
          ...paramsFromArgs,
          subaccountId: params.subaccountId,
        })
      })
    }

    if (params.derivativeOrdersToCreate) {
      message.derivativeOrdersToCreate = params.derivativeOrdersToCreate.map(
        (args) => {
          const paramsFromArgs = {
            ...args,
            price: args.price,
            margin: args.margin,
            triggerPrice: args.triggerPrice || '0',
            quantity: args.quantity,
          }

          return createDerivativeOrder({
            ...args,
            ...paramsFromArgs,
            subaccountId: params.subaccountId,
          })
        },
      )
    }

    const orderInfoToSnakeCase = (orderInfo: any) => ({
      subaccount_id: orderInfo.subaccountId,
      fee_recipient: orderInfo.feeRecipient,
      price: orderInfo.price,
      quantity: orderInfo.quantity,
      cid: orderInfo.cid,
    })

    const spotOrderToSnakeCase = (order: any) => ({
      market_id: order.marketId,
      order_type: order.orderType,
      order_info: orderInfoToSnakeCase(order.orderInfo),
      trigger_price: order.triggerPrice,
    })

    const derivativeOrderToSnakeCase = (order: any) => ({
      market_id: order.marketId,
      order_type: order.orderType,
      order_info: orderInfoToSnakeCase(order.orderInfo),
      margin: order.margin,
      trigger_price: order.triggerPrice,
    })

    const orderDataToSnakeCase = (orderData: any) => ({
      market_id: orderData.marketId,
      subaccount_id: orderData.subaccountId,
      order_hash: orderData.orderHash,
      cid: orderData.cid,
    })

    // Retired fields stay empty to preserve the chain's signing schema.
    const msg = {
      sender: message.sender,
      subaccount_id: message.subaccountId,
      spot_market_ids_to_cancel_all: message.spotMarketIdsToCancelAll,
      derivative_market_ids_to_cancel_all:
        message.derivativeMarketIdsToCancelAll,
      binary_options_market_ids_to_cancel_all: [],
      spot_orders_to_cancel:
        message.spotOrdersToCancel.map(orderDataToSnakeCase),
      derivative_orders_to_cancel:
        message.derivativeOrdersToCancel.map(orderDataToSnakeCase),
      binary_options_orders_to_cancel: [],
      spot_orders_to_create:
        message.spotOrdersToCreate.map(spotOrderToSnakeCase),
      derivative_orders_to_create: message.derivativeOrdersToCreate.map(
        derivativeOrderToSnakeCase,
      ),
      binary_options_orders_to_create: [],
    }

    return {
      type: 'exchange/MsgBatchUpdateOrders',
      value:
        msg as unknown as SnakeCaseKeys<InjectiveExchangeV1Beta1TxPb.MsgBatchUpdateOrders>,
    }
  }

  public toEip712() {
    // Chain-scaled decimals, proto field order, and omitted empty lists come
    // from the amino-json of the proto. Amino and Web3Gw stay on toAmino().
    return toAminoJson(
      InjectiveExchangeV1Beta1TxPb.MsgBatchUpdateOrders,
      this.toProto(),
    )
  }

  public toEip712Types() {
    const eip712 = this.toEip712()
    const types = objectKeysToEip712Types({
      object: eip712.value as Record<string, any>,
      messageType: eip712.type,
    })

    // The chain schema lists order_mask on every cancel entry and omits the
    // zero default from the value. Declaring it here keeps individual cancels
    // on the omitted-field check instead of signing a fabricated zero.
    const orderMask = { name: 'order_mask', type: 'int32' }

    for (const key of [
      'TypeSpotOrdersToCancel',
      'TypeDerivativeOrdersToCancel',
      'TypeBinaryOptionsOrdersToCancel',
    ]) {
      const fields = types.get(key)

      if (!fields || fields.some((field) => field.name === 'order_mask')) {
        continue
      }

      const orderHashIndex = fields.findIndex(
        (field) => field.name === 'order_hash',
      )
      const insertAt =
        orderHashIndex >= 0
          ? orderHashIndex + 1
          : fields.findIndex((field) => field.name === 'subaccount_id') + 1
      const next = [...fields]

      next.splice(Math.max(insertAt, 0), 0, orderMask)
      types.set(key, next)
    }

    return types
  }

  public toWeb3Gw() {
    const amino = this.toAmino()
    const { value } = amino

    return {
      '@type': '/injective.exchange.v1beta1.MsgBatchUpdateOrders',
      ...value,
    }
  }

  public toDirectSign() {
    const proto = this.toProto()

    return {
      type: '/injective.exchange.v1beta1.MsgBatchUpdateOrders',
      message: proto,
    }
  }

  public toBinary(): Uint8Array {
    return InjectiveExchangeV1Beta1TxPb.MsgBatchUpdateOrders.toBinary(
      this.toProto(),
    )
  }
}
