import { decodeResponse } from '../errors/index.js'
import type { Coin } from '../types/index.js'

export type AmountCoin = {
  readonly denom: string
  /** In base units, e.g. `1n` of `inj` is 1e-18 INJ. */
  readonly amount: bigint
}

export const toAmountCoins = (coins: readonly Coin[]): AmountCoin[] =>
  decodeResponse(() =>
    coins.map(({ denom, amount }) => ({ denom, amount: BigInt(amount) })),
  )
