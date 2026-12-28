import * as v from 'valibot'
import { DerivativeOrderType } from './types.js'
import { joinPath } from '../trading/withPath.js'
import { resolveSubaccountId } from '../trading/parties.js'
import { roundOrder, isPreciseEnough } from '../trading/orderTicks.js'
import { OrderType, calculateDerivativeMargin } from '../../encoding/trading.js'
import {
  isZeroDecimal,
  createCidSchema,
  isPositiveDecimal,
  NEEDS_EXACT_DECIMAL,
  createMarketIdSchema,
  createMarketTicksSchema,
  createSubaccountIdSchema,
  createFeeRecipientSchema,
  createExpirationBlockSchema,
  createPositiveDecimalSchema,
  createRoundableDecimalSchema,
  createNonNegativeDecimalSchema,
} from '../trading/schemas.js'
import type { MarketTicks } from '../trading/orderTicks.js'
import type { InjectiveAddress } from '../../types/index.js'
import type { DerivativeOrderRequest } from '../../encoding/exchange-messages.js'
import type {
  DerivativeMarketTicks,
  DerivativeLimitOrderType,
  DerivativeMarketOrderType,
} from './types.js'

/** One way to say how much margin backs an order. */
export type OrderMargin =
  | {
      /** Human-readable, in the quote token, e.g. `'50'`. */
      readonly margin: string
      readonly leverage?: never
      readonly reduceOnly?: false
    }
  | {
      /** Computes the margin from the price and the quantity, e.g. `'5'`. */
      readonly leverage: string
      readonly margin?: never
      readonly reduceOnly?: false
    }
  | {
      /** Only makes a position smaller, so it takes no margin. */
      readonly reduceOnly: true
      readonly margin?: never
      readonly leverage?: never
    }

export type OrderTerms = {
  readonly marketId: string
  /** Defaults to the subaccount `0` of the sender. */
  readonly subaccountId?: string
  /**
   * Human-readable, in the quote token, e.g. `'25.5'`. Rounded to the tick size
   * of the market: down for a buy order, up for a sell order.
   */
  readonly price: string
  /**
   * Human-readable, in contracts, e.g. `'10'`. Rounded down to the tick size of
   * the market.
   */
  readonly quantity: string
  /**
   * The mark price that places the order, human-readable. Required for stop and
   * take orders, and only allowed for those.
   */
  readonly triggerPrice?: string
  /** An `inj1` or `0x` address. Defaults to the sender. */
  readonly feeRecipient?: string
  /** An id of your choice, of at most 36 bytes. */
  readonly cid?: string
  /**
   * Rejects a price or a quantity that is not a multiple of the tick size of
   * the market, instead of rounding it.
   */
  readonly strictTick?: boolean
  /** Rounds with these tick sizes instead of looking the market up. */
  readonly market?: DerivativeMarketTicks
  /**
   * Sends the price and the quantity exactly as given. They are not rounded and
   * the market is not looked up.
   */
  readonly skipRounding?: boolean
}

export type LimitOrderInput = OrderTerms &
  OrderMargin & {
    readonly orderType: DerivativeLimitOrderType
    /**
     * The block height at which the order is canceled. Never when omitted.
     * Required to sign with EIP-712 V1.
     */
    readonly expirationBlock?: bigint
  }

/** The `price` is the worst one to accept. */
export type MarketOrderInput = OrderTerms &
  OrderMargin & { readonly orderType: DerivativeMarketOrderType }

export type ParsedOrder = {
  readonly marketId: string
  readonly subaccountId?: string
  readonly orderType: DerivativeOrderType
  readonly price: string
  readonly quantity: string
  readonly margin?: string
  readonly leverage?: string
  readonly reduceOnly: boolean
  readonly triggerPrice: string
  readonly feeRecipient?: string
  readonly cid?: string
  readonly strictTick: boolean
  readonly market?: DerivativeMarketTicks
  readonly skipRounding: boolean
  readonly expirationBlock?: bigint
}

type PlanOrderParams = {
  readonly order: ParsedOrder
  readonly sender: InjectiveAddress
  readonly path?: string
}

type EncodeOrder = (
  ticks: ReadonlyMap<string, MarketTicks>,
) => DerivativeOrderRequest

type MarginInput = Pick<ParsedOrder, 'margin' | 'leverage' | 'reduceOnly'>

export const DERIVATIVE_LIMIT_ORDER_TYPES = [
  DerivativeOrderType.buy,
  DerivativeOrderType.sell,
  DerivativeOrderType.stopBuy,
  DerivativeOrderType.stopSell,
  DerivativeOrderType.takeBuy,
  DerivativeOrderType.takeSell,
  DerivativeOrderType.buyPostOnly,
  DerivativeOrderType.sellPostOnly,
] as const satisfies readonly DerivativeLimitOrderType[]

const DERIVATIVE_MARKET_ORDER_TYPES = [
  DerivativeOrderType.buy,
  DerivativeOrderType.sell,
  DerivativeOrderType.stopBuy,
  DerivativeOrderType.stopSell,
  DerivativeOrderType.takeBuy,
  DerivativeOrderType.takeSell,
  DerivativeOrderType.buyAtomic,
  DerivativeOrderType.sellAtomic,
] as const satisfies readonly DerivativeMarketOrderType[]

const isConditional = (orderType: DerivativeOrderType): boolean =>
  orderType === DerivativeOrderType.stopBuy ||
  orderType === DerivativeOrderType.stopSell ||
  orderType === DerivativeOrderType.takeBuy ||
  orderType === DerivativeOrderType.takeSell

const hasOneMargin = ({
  margin,
  leverage,
  reduceOnly,
}: MarginInput): boolean => {
  if (reduceOnly) {
    return (
      leverage === undefined && (margin === undefined || isZeroDecimal(margin))
    )
  }

  return margin === undefined
    ? leverage !== undefined
    : leverage === undefined && isPositiveDecimal(margin)
}

const createOrderSchema = <const Name extends DerivativeOrderType>(
  orderTypes: readonly Name[],
) =>
  v.pipe(
    v.object({
      marketId: createMarketIdSchema(),
      orderType: v.picklist(orderTypes),
      cid: v.optional(createCidSchema()),
      price: createRoundableDecimalSchema(),
      quantity: createRoundableDecimalSchema(),
      strictTick: v.optional(v.boolean(), false),
      skipRounding: v.optional(v.boolean(), false),
      reduceOnly: v.optional(v.boolean(), false),
      market: v.optional(createMarketTicksSchema()),
      leverage: v.optional(createPositiveDecimalSchema()),
      subaccountId: v.optional(createSubaccountIdSchema()),
      feeRecipient: v.optional(createFeeRecipientSchema()),
      margin: v.optional(createNonNegativeDecimalSchema()),
      triggerPrice: v.optional(createNonNegativeDecimalSchema(), '0'),
    }),
    v.forward(
      v.check(
        (order) => hasOneMargin(order),
        'Expected either a margin above zero, a leverage or `reduceOnly: true`',
      ),
      ['margin'],
    ),
    v.forward(
      v.check(
        ({ orderType, triggerPrice }) =>
          !isConditional(orderType) || isPositiveDecimal(triggerPrice),
        'Expected a trigger price above zero for a stop or take order',
      ),
      ['triggerPrice'],
    ),
    v.forward(
      v.check(
        ({ orderType, triggerPrice }) =>
          isConditional(orderType) || !isPositiveDecimal(triggerPrice),
        'Expected a trigger price only for stop and take orders',
      ),
      ['triggerPrice'],
    ),
    v.forward(
      v.check(
        (order) => isPreciseEnough(order.price, order),
        NEEDS_EXACT_DECIMAL,
      ),
      ['price'],
    ),
    v.forward(
      v.check(
        (order) => isPreciseEnough(order.quantity, order),
        NEEDS_EXACT_DECIMAL,
      ),
      ['quantity'],
    ),
  )

export const createLimitOrderSchema = () =>
  v.intersect([
    createOrderSchema(DERIVATIVE_LIMIT_ORDER_TYPES),
    v.object({ expirationBlock: v.optional(createExpirationBlockSchema()) }),
  ])

export const createMarketOrderSchema = () =>
  createOrderSchema(DERIVATIVE_MARKET_ORDER_TYPES)

export const planOrder = ({
  order,
  sender,
  path,
}: PlanOrderParams): EncodeOrder => {
  const { cid, leverage, feeRecipient } = order
  const orderType = OrderType[order.orderType]
  const subaccountId = resolveSubaccountId(
    sender,
    order.subaccountId,
    joinPath(path, 'subaccountId'),
  )

  return (ticks) => {
    const { price, quantity } = roundOrder({ path, order, ticks, orderType })

    return {
      price,
      quantity,
      orderType,
      subaccountId,
      marketId: order.marketId,
      triggerPrice: order.triggerPrice,
      expirationBlock: order.expirationBlock,
      margin:
        leverage === undefined
          ? (order.margin ?? '0')
          : calculateDerivativeMargin({ price, quantity, leverage }),
      ...(cid && { cid }),
      ...(feeRecipient && { feeRecipient }),
    }
  }
}
