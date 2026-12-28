import {
  BasicAllowance,
  PeriodicAllowance,
  AllowedMsgAllowance,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/feegrant_pb'
import { toAmountCoins } from '../amountCoins.js'
import { fromTimestampProto } from '../../encoding/time.js'
import { decodeResponse, UnexpectedResponseError } from '../../errors/index.js'
import {
  BASIC_ALLOWANCE,
  PERIODIC_ALLOWANCE,
  ALLOWED_MSG_ALLOWANCE,
} from './typeUrls.js'
import type { ProtoAny } from '../../encoding/index.js'
import type {
  FeeGrantRecord,
  BasicAllowanceInput,
  DecodedFeeAllowance,
  BasicAllowanceLimits,
  DecodedPeriodicAllowance,
} from './types.js'

type RawFeeGrant = {
  readonly granter: string
  readonly grantee: string
  readonly allowance?: ProtoAny
}

const toLimits = ({
  spendLimit,
  expiration: timestamp,
}: BasicAllowance): BasicAllowanceLimits => {
  const expiration = fromTimestampProto(timestamp)

  return {
    ...(spendLimit.length > 0 && { spendLimit: toAmountCoins(spendLimit) }),
    ...(expiration && { expiration }),
  }
}

const decodeSpendAllowance = ({
  value,
  typeUrl,
}: ProtoAny): BasicAllowanceInput | DecodedPeriodicAllowance | undefined => {
  switch (typeUrl) {
    case BASIC_ALLOWANCE:
      return { type: 'basic', ...toLimits(BasicAllowance.fromBinary(value)) }
    case PERIODIC_ALLOWANCE: {
      const { basic, period, ...allowance } =
        PeriodicAllowance.fromBinary(value)
      const periodReset = fromTimestampProto(allowance.periodReset)

      if (!periodReset) {
        throw new UnexpectedResponseError(
          'The periodic allowance is incomplete',
        )
      }

      return {
        type: 'periodic',
        basic: basic ? toLimits(basic) : {},
        periodSeconds: period?.seconds ?? 0n,
        periodSpendLimit: toAmountCoins(allowance.periodSpendLimit),
        periodCanSpend: toAmountCoins(allowance.periodCanSpend),
        periodReset,
      }
    }
    default:
      return undefined
  }
}

const decodeKnownAllowance = (
  any: ProtoAny,
): DecodedFeeAllowance | undefined => {
  if (any.typeUrl !== ALLOWED_MSG_ALLOWANCE) {
    return decodeSpendAllowance(any)
  }

  const { allowance: nested, allowedMessages } = AllowedMsgAllowance.fromBinary(
    any.value,
  )
  const allowance = nested && decodeSpendAllowance(nested)

  return allowance && { type: 'allowedMsg', allowance, allowedMessages }
}

export const toFeeGrantRecord = ({
  granter,
  grantee,
  allowance,
}: RawFeeGrant): FeeGrantRecord => {
  if (!allowance) {
    throw new UnexpectedResponseError('The fee grant has no allowance')
  }

  const { typeUrl, value } = allowance

  return {
    granter,
    grantee,
    allowance: decodeResponse(() => decodeKnownAllowance(allowance)) ?? {
      type: 'unknown',
      typeUrl,
      value,
    },
  }
}
