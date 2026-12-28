import * as v from 'valibot'
import { joinPath } from '../trading/withPath.js'
import { resolveSubaccountId } from '../trading/parties.js'
import {
  createCidSchema,
  createMarketIdSchema,
  createOrderHashSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import type { InjectiveAddress } from '../../types/index.js'
import type { OrderToCancel } from '../../encoding/exchange-messages.js'

/** Needs an `orderHash` or a `cid`. */
export type CancelOrderInput = {
  readonly marketId: string
  /** Defaults to the subaccount `0` of the sender. */
  readonly subaccountId?: string
  readonly orderHash?: string
  /** The client order id. */
  readonly cid?: string
}

export const createCancelSchema = () =>
  v.pipe(
    v.object({
      marketId: createMarketIdSchema(),
      cid: v.optional(createCidSchema()),
      subaccountId: v.optional(createSubaccountIdSchema()),
      orderHash: v.optional(createOrderHashSchema()),
    }),
    v.forward(
      v.check(
        ({ cid, orderHash }) => Boolean(cid || orderHash),
        'Expected an order hash or a cid',
      ),
      ['orderHash'],
    ),
  )

export const toOrderToCancel = (
  { cid, marketId, orderHash, subaccountId }: CancelOrderInput,
  sender: InjectiveAddress,
  path?: string,
): OrderToCancel => ({
  marketId,
  subaccountId: resolveSubaccountId(
    sender,
    subaccountId,
    joinPath(path, 'subaccountId'),
  ),
  ...(cid && { cid }),
  ...(orderHash && { orderHash }),
})
