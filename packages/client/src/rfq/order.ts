import * as v from 'valibot'
import { validateInput } from '../extension/index.js'
import { normalizeDecimalString } from '../encoding/decimal.js'
import {
  createCidSchema,
  createMarketIdSchema,
  createPositiveDecimalSchema,
} from '../actions/trading/schemas.js'

export type RfqDirection = 'long' | 'short'

export const RfqDirection = {
  long: 'long',
  short: 'short',
} as const satisfies Record<RfqDirection, RfqDirection>

/** What to do with the quantity that no quote filled. */
export type UnfilledAction =
  | { readonly type: 'limit'; readonly price: string }
  | { readonly type: 'market' }

type RfqOrderTerms = {
  readonly marketId: string
  readonly direction: RfqDirection
  readonly quantity: string
  /** The highest price for a long, the lowest one for a short. */
  readonly worstPrice: string
  /** The index of the subaccount. Defaults to `0`. */
  readonly subaccountNonce?: number
  /** An id of your own, of at most 36 bytes. */
  readonly cid?: string
}

type RfqOrderMargin =
  | { readonly margin: string; readonly reduceOnly?: false }
  /** Only closes a position, so it needs no margin. */
  | { readonly reduceOnly: true; readonly margin?: never }

/** An order that the orderbook can't take over. */
export type RfqSignedOrder = RfqOrderTerms & RfqOrderMargin

export type RfqOrder = RfqSignedOrder & {
  /** Without it, the rest of a partial fill is dropped. */
  readonly unfilledAction?: UnfilledAction
}

export type ResolvedRfqOrder = {
  readonly marketId: string
  readonly direction: RfqDirection
  readonly quantity: string
  readonly worstPrice: string
  readonly margin: string
  readonly subaccountNonce: number
  readonly cid?: string
  readonly unfilledAction?: UnfilledAction
}

const MAX_UINT32 = 2 ** 32 - 1

export const createCanonicalDecimalSchema = () =>
  v.pipe(createPositiveDecimalSchema(), v.transform(normalizeDecimalString))

export const createDirectionSchema = () =>
  v.picklist([RfqDirection.long, RfqDirection.short])

export const createSubaccountNonceSchema = () =>
  v.optional(
    v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(MAX_UINT32)),
    0,
  )

export const createOrderEntries = () => ({
  marketId: createMarketIdSchema(),
  direction: createDirectionSchema(),
  cid: v.optional(createCidSchema()),
  reduceOnly: v.optional(v.boolean()),
  quantity: createCanonicalDecimalSchema(),
  worstPrice: createCanonicalDecimalSchema(),
  subaccountNonce: createSubaccountNonceSchema(),
  margin: v.optional(createCanonicalDecimalSchema()),
})

type MarginInput = {
  readonly margin?: string | undefined
  readonly reduceOnly?: boolean | undefined
}

export const hasOneMargin = ({ margin, reduceOnly }: MarginInput): boolean =>
  reduceOnly ? margin === undefined : margin !== undefined

export const NEEDS_ONE_MARGIN =
  'Pass either a margin above zero, or `reduceOnly: true`'

const createOrderSchema = () =>
  v.pipe(
    v.object({
      ...createOrderEntries(),
      unfilledAction: v.optional(
        v.variant('type', [
          v.object({ type: v.literal('market') }),
          v.object({
            type: v.literal('limit'),
            price: createCanonicalDecimalSchema(),
          }),
        ]),
      ),
    }),
    v.forward(
      v.check((order) => hasOneMargin(order), NEEDS_ONE_MARGIN),
      ['margin'],
    ),
    v.transform(({ reduceOnly: _reduceOnly, margin = '0', ...order }) => ({
      ...order,
      margin,
    })),
  )

export const resolveOrder = (order: RfqOrder): ResolvedRfqOrder =>
  validateInput(createOrderSchema(), order)
