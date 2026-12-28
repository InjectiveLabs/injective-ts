import * as v from 'valibot'
import { bech32 } from '@scure/base'
import { invalid } from '../../errors/index.js'
import { createCoinEntries } from '../bank/coins.js'
import { parseUnits } from '../../encoding/decimal.js'
import type { Coin } from '../../types/index.js'

export type StakeRequest = {
  /** A `string` is in INJ, e.g. `'1.5'`. A `bigint` is in base units. */
  readonly amount: string | bigint
  /** Set it when a `string` amount is in base units too. */
  readonly raw?: boolean
}

const INJ_DENOM = 'inj'
const INJ_DECIMALS = 18
const ADDRESS_LENGTH = 20
const VALIDATOR_PREFIX = 'injvaloper'

const isValidatorAddress = (address: string): boolean => {
  const decoded = bech32.decodeUnsafe(address)

  return (
    decoded?.prefix === VALIDATOR_PREFIX &&
    bech32.fromWordsUnsafe(decoded.words)?.length === ADDRESS_LENGTH
  )
}

export const createValidatorAddressSchema = () =>
  v.pipe(
    v.string(),
    v.check(
      isValidatorAddress,
      ({ input }) => `Invalid validator address: ${input}`,
    ),
    v.toLowerCase(),
  )

export const createStakeEntries = () => {
  const { raw, amount } = createCoinEntries()

  return { raw, amount }
}

export const toStakeCoin = ({ raw, amount }: StakeRequest): Coin => {
  if (raw || typeof amount === 'bigint') {
    return { denom: INJ_DENOM, amount: BigInt(amount).toString() }
  }

  try {
    return {
      denom: INJ_DENOM,
      amount: parseUnits(amount, INJ_DECIMALS).toString(),
    }
  } catch (error) {
    throw invalid(
      'amount',
      `Expected at most ${INJ_DECIMALS} decimals, received ${amount}`,
      error,
    )
  }
}
