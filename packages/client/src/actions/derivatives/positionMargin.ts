import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { resolveSender, resolveSubaccountId } from '../trading/parties.js'
import {
  createMarketIdSchema,
  createSubaccountIdSchema,
  createPositiveDecimalSchema,
} from '../trading/schemas.js'
import type { PrepareContext } from '../context.js'
import type { RequestOptions, InjectiveAddress } from '../../types/index.js'

type PositionMargin = {
  readonly marketId: string
  readonly amount: string
  readonly subaccountId?: string
}

type ResolvedPositionMargin = Required<PositionMargin> & {
  readonly sender: InjectiveAddress
}

export const createPositionMarginEntries = () => ({
  marketId: createMarketIdSchema(),
  amount: createPositiveDecimalSchema(),
  sender: v.optional(createAddressSchema()),
  subaccountId: v.optional(createSubaccountIdSchema()),
})

export const resolvePositionMargin = async (
  context: PrepareContext,
  {
    amount,
    marketId,
    subaccountId,
    sender: from,
  }: PositionMargin & { readonly sender?: InjectiveAddress },
  options?: RequestOptions,
): Promise<ResolvedPositionMargin> => {
  const sender = await resolveSender(context, from, options)

  return {
    amount,
    sender,
    marketId,
    subaccountId: resolveSubaccountId(sender, subaccountId),
  }
}
