import * as v from 'valibot'
import { joinPath } from '../trading/withPath.js'
import { OrderType } from '../../encoding/trading.js'
import { resolveSubaccountId } from '../trading/parties.js'
import { SpotLimitOrderType, SpotMarketOrderType } from './types.js'
import { roundOrder, isPreciseEnough } from '../trading/orderTicks.js'
import {
  createCidSchema,
  NEEDS_EXACT_DECIMAL,
  createMarketIdSchema,
  createMarketTicksSchema,
  createSubaccountIdSchema,
  createFeeRecipientSchema,
  createExpirationBlockSchema,
  createRoundableDecimalSchema,
} from '../trading/schemas.js'
import type { MarketTicks } from '../trading/orderTicks.js'
import type { InjectiveAddress } from '../../types/index.js'
import type { SpotOrderType, SpotMarketTicks } from './types.js'
import type { SpotOrderRequest as EncodedSpotOrder } from '../../encoding/exchange-messages.js'

export type SpotOrderRequest = {
  readonly marketId: string
  /**
   * Human-readable, in the quote token. Rounded to the tick size of the market:
   * down for a buy order, up for a sell order.
   */
  readonly price: string
  /**
   * Human-readable, in the base token. Rounded down to the tick size of the
   * market.
   */
  readonly quantity: string
  /** Defaults to subaccount `0`, which spends the bank balance. */
  readonly subaccountId?: string
  /** An id of your own for the order, of at most 36 bytes. */
  readonly cid?: string
  /** Gets a part of the fee. Defaults to the sender. */
  readonly feeRecipient?: string
  /** Rejects what is not a multiple of a tick size instead of rounding it. */
  readonly strictTick?: boolean
  /** The tick sizes to round with. Looked up when omitted. */
  readonly market?: SpotMarketTicks
  /**
   * Sends the price and the quantity as they are, still human-readable: without
   * looking up the market or rounding.
   */
  readonly skipRounding?: boolean
}

export type SpotLimitOrderRequest = SpotOrderRequest & {
  readonly orderType: SpotLimitOrderType
  /**
   * The block height at which the order is canceled. Never when omitted.
   * Required to sign with EIP-712 V1.
   */
  readonly expirationBlock?: bigint
}

export type SpotMarketOrderRequest = SpotOrderRequest & {
  readonly orderType: SpotMarketOrderType
}

export type SpotOrderInput = {
  readonly marketId: string
  readonly orderType: SpotOrderType
  readonly price: string
  readonly quantity: string
  readonly subaccountId?: string
  readonly cid?: string
  readonly feeRecipient?: string
  readonly strictTick: boolean
  readonly market?: SpotMarketTicks
  readonly skipRounding: boolean
  readonly expirationBlock?: bigint
}

type PlanSpotOrderParams = {
  readonly order: SpotOrderInput
  readonly sender: InjectiveAddress
  readonly path?: string
}

type EncodeOrder = (ticks: ReadonlyMap<string, MarketTicks>) => EncodedSpotOrder

const createOrderEntries = () => ({
  marketId: createMarketIdSchema(),
  cid: v.optional(createCidSchema()),
  price: createRoundableDecimalSchema(),
  quantity: createRoundableDecimalSchema(),
  market: v.optional(createMarketTicksSchema()),
  strictTick: v.optional(v.boolean(), false),
  skipRounding: v.optional(v.boolean(), false),
  subaccountId: v.optional(createSubaccountIdSchema()),
  feeRecipient: v.optional(createFeeRecipientSchema()),
})

const createOrderTypeSchema = <Type extends SpotOrderType>(
  types: Record<Type, Type>,
  kind: string,
) => {
  const names = Object.values<Type>(types)

  return v.picklist(
    names,
    `Expected the type of a spot ${kind}: ${names.join(', ')}`,
  )
}

export const createLimitOrderSchema = () =>
  v.pipe(
    v.object({
      ...createOrderEntries(),
      expirationBlock: v.optional(createExpirationBlockSchema()),
      orderType: createOrderTypeSchema(SpotLimitOrderType, 'limit order'),
    }),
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

export const createMarketOrderSchema = () =>
  v.pipe(
    v.object({
      ...createOrderEntries(),
      orderType: createOrderTypeSchema(SpotMarketOrderType, 'market order'),
    }),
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

export const planSpotOrder = ({
  order,
  sender,
  path,
}: PlanSpotOrderParams): EncodeOrder => {
  const orderType = OrderType[order.orderType]
  const subaccountId = resolveSubaccountId(
    sender,
    order.subaccountId,
    joinPath(path, 'subaccountId'),
  )

  return (ticks) => ({
    orderType,
    subaccountId,
    cid: order.cid,
    marketId: order.marketId,
    feeRecipient: order.feeRecipient,
    expirationBlock: order.expirationBlock,
    ...roundOrder({ path, order, ticks, orderType }),
  })
}
