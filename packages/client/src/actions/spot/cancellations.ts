import * as v from 'valibot'
import {
  createCidSchema,
  createMarketIdSchema,
  createOrderHashSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'

/** Needs an `orderHash` or a `cid`. */
export type SpotOrderToCancel = {
  readonly marketId: string
  /** Defaults to subaccount `0`. */
  readonly subaccountId?: string
  readonly orderHash?: string
  /** The id that you gave the order. */
  readonly cid?: string
}

export const createCancelEntries = () => ({
  cid: v.optional(createCidSchema()),
  marketId: createMarketIdSchema(),
  orderHash: v.optional(createOrderHashSchema()),
  subaccountId: v.optional(createSubaccountIdSchema()),
})

export const hasOrderId = ({
  cid,
  orderHash,
}: Pick<SpotOrderToCancel, 'cid' | 'orderHash'>): boolean =>
  cid !== undefined || orderHash !== undefined

export const MISSING_ORDER_ID = 'Expected an `orderHash` or a `cid`'
