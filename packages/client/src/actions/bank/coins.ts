import * as v from 'valibot'
import { createDenomSchema } from '../schemas.js'
import { parseUnits } from '../../encoding/decimal.js'
import { fetchDenomDecimals } from './metadataCache.js'
import { invalid, ValidationError } from '../../errors/index.js'
import type {
  Coin,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type CoinRequest = {
  /**
   * A `string` is a human-readable amount, e.g. `'1.5'`. A `bigint` is in base
   * units.
   */
  readonly amount: string | bigint
  /** E.g. `inj`, or `peggy0x...` for a bridged token. */
  readonly denom: string
  /** Decimals of the denom. Looked up when omitted. */
  readonly decimals?: number
  /** Set it when a `string` amount is in base units too. */
  readonly raw?: boolean
}

export type CoinInput = CoinRequest & {
  readonly raw: boolean
}

const MAX_DECIMALS = 255

export const createCoinEntries = () => ({
  raw: v.optional(v.boolean(), false),
  denom: createDenomSchema(),
  amount: v.union([v.string(), v.bigint()], 'Expected a string or a bigint'),
  decimals: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_DECIMALS)),
  ),
})

export const isValidAmount = ({
  raw,
  amount,
}: Pick<CoinInput, 'raw' | 'amount'>): boolean =>
  typeof amount === 'bigint'
    ? amount > 0n
    : (raw ? /^\d+$/ : /^\d*(?:\.\d*)?$/).test(amount) && /[1-9]/.test(amount)

export const INVALID_AMOUNT =
  'Expected an amount above zero, without decimals when in base units'

export const createCoinSchema = () =>
  v.pipe(
    v.object(createCoinEntries()),
    v.forward(
      v.check((coin) => isValidAmount(coin), INVALID_AMOUNT),
      ['amount'],
    ),
  )

export const resolveAmount = async (
  context: TransportContext,
  { raw, denom, amount, decimals }: CoinInput,
  path: string,
  options?: RequestOptions,
): Promise<bigint> => {
  if (raw || typeof amount === 'bigint') {
    return BigInt(amount)
  }

  try {
    return parseUnits(
      amount,
      decimals ?? (await fetchDenomDecimals(context, denom, options)),
    )
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error
    }

    throw invalid(path, error.message, error)
  }
}

/** The chain wants the coins sorted, and each denom once. */
export const mergeCoins = (coins: readonly Coin[]): Coin[] => {
  const totals = new Map<string, bigint>()

  for (const { denom, amount } of coins) {
    totals.set(denom, (totals.get(denom) ?? 0n) + BigInt(amount))
  }

  return [...totals.keys()]
    .sort()
    .map((denom) => ({ denom, amount: String(totals.get(denom)) }))
}

export const resolveCoins = async (
  context: TransportContext,
  coins: readonly CoinInput[],
  path: string,
  options?: RequestOptions,
): Promise<Coin[]> =>
  mergeCoins(
    await Promise.all(
      coins.map(async (coin, index) => ({
        denom: coin.denom,
        amount: String(
          await resolveAmount(
            context,
            coin,
            `${path}.${index}.amount`,
            options,
          ),
        ),
      })),
    ),
  )
