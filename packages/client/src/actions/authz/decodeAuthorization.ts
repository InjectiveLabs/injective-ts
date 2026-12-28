import { bytesToUtf8 } from '@noble/hashes/utils'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { ContractExecutionCompatAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/authz_pb'
import {
  MaxCallsLimit,
  MaxFundsLimit,
  CombinedLimit,
  AcceptedMessagesFilter,
  AcceptedMessageKeysFilter,
  ContractExecutionAuthorization,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/authz_pb'
import { toAmountCoins } from '../amountCoins.js'
import { fromTimestampProto } from '../../encoding/time.js'
import { decodeResponse, UnexpectedResponseError } from '../../errors/index.js'
import {
  COMBINED_LIMIT,
  MAX_CALLS_LIMIT,
  MAX_FUNDS_LIMIT,
  ALLOW_ALL_FILTER,
  ACCEPTED_KEYS_FILTER,
  GENERIC_AUTHORIZATION,
  ACCEPTED_MESSAGES_FILTER,
  CONTRACT_EXECUTION_AUTHORIZATION,
  CONTRACT_EXECUTION_COMPAT_AUTHORIZATION,
} from './typeUrls.js'
import type { ContractGrant } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/authz_pb'
import type { ProtoAny } from '../../encoding/index.js'
import type { ProtoTimestamp } from '../../encoding/time.js'
import type {
  AuthzGrant,
  ContractGrantLimit,
  DecodedAuthorization,
  DecodedContractGrant,
  DecodedContractGrantFilter,
} from './types.js'

type RawGrant = {
  readonly granter: string
  readonly grantee: string
  readonly authorization?: ProtoAny
  readonly expiration?: ProtoTimestamp
}

const decodeLimit = (any?: ProtoAny): ContractGrantLimit | undefined => {
  switch (any?.typeUrl) {
    case MAX_CALLS_LIMIT: {
      const { remaining } = MaxCallsLimit.fromBinary(any.value)

      return { type: 'maxCalls', remaining }
    }
    case MAX_FUNDS_LIMIT: {
      const { amounts } = MaxFundsLimit.fromBinary(any.value)

      return { type: 'maxFunds', amounts: toAmountCoins(amounts) }
    }
    case COMBINED_LIMIT: {
      const { amounts, callsRemaining } = CombinedLimit.fromBinary(any.value)

      return {
        type: 'combined',
        callsRemaining,
        amounts: toAmountCoins(amounts),
      }
    }
    default:
      return undefined
  }
}

const decodeFilter = (
  any?: ProtoAny,
): DecodedContractGrantFilter | undefined => {
  switch (any?.typeUrl) {
    case ALLOW_ALL_FILTER:
      return { type: 'allowAll' }
    case ACCEPTED_KEYS_FILTER: {
      const { keys } = AcceptedMessageKeysFilter.fromBinary(any.value)

      return { type: 'acceptedKeys', keys }
    }
    case ACCEPTED_MESSAGES_FILTER: {
      const { messages } = AcceptedMessagesFilter.fromBinary(any.value)

      return {
        type: 'acceptedMessages',
        messages: messages.map(bytesToUtf8),
      }
    }
    default:
      return undefined
  }
}

const decodeContractGrants = (
  grants: readonly ContractGrant[],
): DecodedContractGrant[] | undefined => {
  const decoded = grants.flatMap(({ contract, ...grant }) => {
    const limit = decodeLimit(grant.limit)
    const filter = decodeFilter(grant.filter)

    return limit && filter ? [{ contract, limit, filter }] : []
  })

  return decoded.length === grants.length ? decoded : undefined
}

const decodeKnownAuthorization = ({
  value,
  typeUrl,
}: ProtoAny): DecodedAuthorization | undefined => {
  switch (typeUrl) {
    case GENERIC_AUTHORIZATION: {
      const { msg } = GenericAuthorization.fromBinary(value)

      return { type: 'generic', msgTypeUrl: msg }
    }
    case CONTRACT_EXECUTION_COMPAT_AUTHORIZATION: {
      const grants = decodeContractGrants(
        ContractExecutionCompatAuthorization.fromBinary(value).grants,
      )

      return grants && { type: 'contractExecutionCompat', grants }
    }
    case CONTRACT_EXECUTION_AUTHORIZATION: {
      const grants = decodeContractGrants(
        ContractExecutionAuthorization.fromBinary(value).grants,
      )

      return grants && { type: 'contractExecution', grants }
    }
    default:
      return undefined
  }
}

export const toAuthzGrant = ({
  granter,
  grantee,
  authorization,
  expiration: timestamp,
}: RawGrant): AuthzGrant => {
  if (!authorization) {
    throw new UnexpectedResponseError('The grant has no authorization')
  }

  const { typeUrl, value } = authorization
  const expiration = fromTimestampProto(timestamp)

  return {
    granter,
    grantee,
    authorization: decodeResponse(() =>
      decodeKnownAuthorization(authorization),
    ) ?? { type: 'unknown', typeUrl, value },
    ...(expiration && { expiration }),
  }
}
