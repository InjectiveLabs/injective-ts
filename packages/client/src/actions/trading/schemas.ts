import * as v from 'valibot'
import { isSubaccountId } from '../../encoding/subaccount.js'
import { parseUnits, RoundingMode } from '../../encoding/decimal.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import type { Hex } from '../../types/index.js'

export type MarketFilter = {
  readonly marketId?: string
  /** Several markets. Merged with `marketId`. */
  readonly marketIds?: readonly string[]
}

export type TradeFilter = MarketFilter & {
  readonly subaccountId?: string
  readonly subaccountIds?: readonly string[]
  readonly accountAddress?: string
  readonly cid?: string
}

const DEC_PRECISION = 18
const MAX_CID_BYTES = 36
const MAX_INT64 = 2n ** 63n - 1n

const HASH = /^0x[0-9a-f]{64}$/i

const toDecUnits = (
  value: string,
  rounding: RoundingMode = RoundingMode.exact,
): bigint | undefined => {
  try {
    return parseUnits(value, DEC_PRECISION, { rounding })
  } catch {
    return undefined
  }
}

export const isExactDecimal = (value: string): boolean =>
  toDecUnits(value) !== undefined

export const isPositiveDecimal = (value = ''): boolean =>
  (toDecUnits(value) ?? 0n) > 0n

export const isZeroDecimal = (value: string): boolean =>
  toDecUnits(value) === 0n

export const NEEDS_EXACT_DECIMAL = `Expected at most ${DEC_PRECISION} decimals`

const toLowerCaseHex = (value: string): Hex => value.toLowerCase() as Hex

const createHashSchema = (name: string) =>
  v.pipe(
    v.string(),
    v.regex(HASH, `Expected ${name}: \`0x\` and 64 hex digits`),
    v.transform(toLowerCaseHex),
  )

export const createMarketIdSchema = () => createHashSchema('a market id')

export const createOrderHashSchema = () => createHashSchema('an order hash')

export const createSubaccountIdSchema = () =>
  v.pipe(
    v.string(),
    v.check(
      (value) => isSubaccountId(value),
      'Expected a subaccount id: `0x` and 64 hex digits',
    ),
    v.transform(toLowerCaseHex),
  )

/** An empty list would otherwise mean everything. */
export const createIdListSchema = <
  Schema extends v.GenericSchema<string, string>,
>(
  schema: Schema,
) => v.pipe(v.array(schema), v.nonEmpty('Expected at least one id'))

export const createMarketFilterEntries = () => ({
  marketId: v.optional(createMarketIdSchema()),
  marketIds: v.optional(createIdListSchema(createMarketIdSchema())),
})

export const toMarketIds = ({
  marketId,
  marketIds = [],
}: MarketFilter): string[] => [
  ...new Set([...(marketId ? [marketId] : []), ...marketIds]),
]

export const createCidSchema = () =>
  v.pipe(
    v.string(),
    v.nonEmpty('Expected a client order id'),
    v.maxBytes(
      MAX_CID_BYTES,
      `Expected a client order id of at most ${MAX_CID_BYTES} bytes`,
    ),
  )

export const createFeeRecipientSchema = () =>
  v.union(
    [v.literal(''), createAddressSchema()],
    'Expected an address, or an empty string',
  )

export const createRoundableDecimalSchema = () =>
  v.pipe(
    v.string(),
    v.check(
      (value) => (toDecUnits(value, RoundingMode.down) ?? 0n) > 0n,
      'Expected a decimal number above zero',
    ),
  )

export const createPositiveDecimalSchema = () =>
  v.pipe(
    v.string(),
    v.check(
      (value) => isPositiveDecimal(value),
      `Expected a number above zero with at most ${DEC_PRECISION} decimals`,
    ),
  )

export const createNonNegativeDecimalSchema = () =>
  v.pipe(
    v.string(),
    v.check(
      (value) => (toDecUnits(value) ?? -1n) >= 0n,
      `Expected zero or more, with at most ${DEC_PRECISION} decimals`,
    ),
  )

export const createMarketTicksSchema = () =>
  v.object({
    minPriceTickSize: createPositiveDecimalSchema(),
    minQuantityTickSize: createPositiveDecimalSchema(),
  })

export const createExpirationBlockSchema = () =>
  v.pipe(
    v.bigint(),
    v.gtValue(0n),
    v.maxValue(MAX_INT64, `Expected at most ${MAX_INT64}`),
  )

export const createTradeFilterEntries = () => ({
  ...createMarketFilterEntries(),
  cid: v.optional(createCidSchema()),
  accountAddress: v.optional(createAddressSchema()),
  subaccountId: v.optional(createSubaccountIdSchema()),
  subaccountIds: v.optional(createIdListSchema(createSubaccountIdSchema())),
})

export const hasTradeFilter = ({
  cid,
  marketId,
  marketIds,
  subaccountId,
  subaccountIds,
  accountAddress,
}: TradeFilter): boolean =>
  [cid, marketId, marketIds, subaccountId, subaccountIds, accountAddress].some(
    (filter) => filter !== undefined,
  )

export const MISSING_TRADE_FILTER =
  'Expected a market, a subaccount, an account or a cid'

export const createOrderbookRequestSchema = () =>
  v.object({
    marketId: createMarketIdSchema(),
    depth: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  })
