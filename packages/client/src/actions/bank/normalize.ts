import { decodeResponse } from '../../errors/index.js'
import type { Coin } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/v1beta1/coin_pb'
import type { Metadata } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/bank_pb'
import type { BankBalance, DenomMetadata } from './types.js'

export const toBankBalance = ({ denom, amount }: Coin): BankBalance =>
  decodeResponse(() => ({
    denom,
    amount: BigInt(amount),
  }))

const resolveDecimals = ({
  display,
  decimals,
  denomUnits,
}: Metadata): number | undefined => {
  // Zero also stands for a field that was never set.
  if (decimals > 0) {
    return decimals
  }

  const displayUnit = denomUnits.find(({ denom }) => denom === display)

  if (displayUnit) {
    return displayUnit.exponent
  }

  return denomUnits.length > 0
    ? Math.max(...denomUnits.map(({ exponent }) => exponent))
    : undefined
}

export const toDenomMetadata = (metadata: Metadata): DenomMetadata => {
  const { uri, base, name, symbol, display, uriHash, description } = metadata
  const decimals = resolveDecimals(metadata)

  return {
    base,
    display,
    name,
    symbol,
    description,
    ...(decimals !== undefined && { decimals }),
    denomUnits: metadata.denomUnits.map(({ denom, exponent, aliases }) => ({
      denom,
      exponent,
      aliases: [...aliases],
    })),
    uri,
    uriHash,
  }
}
