import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { ContractExecutionCompatAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/authz_pb'
import {
  MaxCallsLimit,
  MaxFundsLimit,
  CombinedLimit,
  AllowAllMessagesFilter,
  AcceptedMessagesFilter,
  AcceptedMessageKeysFilter,
  ContractExecutionAuthorization,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/authz_pb'
import { encodeMsg, toProtoAny } from '../encodeMsg.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  survivesJsonParsing,
  createContractMessageSchema,
} from './contractMessage.js'
import {
  AuthorizationType,
  ContractGrantLimitType,
  ContractGrantFilterType,
} from './types.js'
import {
  hasNoDuplicates,
  createMsgTypeUrlSchema,
  createNonEmptyCoinsSchema,
} from '../grantSchemas.js'
import {
  MSG_EXEC,
  MSG_GRANT,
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
import type { EncodeMsgParams } from '../encodeMsg.js'
import type { EncodedMsg } from '../../types/index.js'

const MAX_UINT64 = 2n ** 64n - 1n

const HAS_INTEGERS = 'it has integer fields'

const createCallCountSchema = () =>
  v.pipe(
    v.bigint(),
    v.minValue(1n, 'Expected at least one call'),
    v.maxValue(MAX_UINT64),
  )

const createLimitSchema = () =>
  v.variant('type', [
    v.object({
      type: v.literal(ContractGrantLimitType.maxCalls),
      remaining: createCallCountSchema(),
    }),
    v.object({
      type: v.literal(ContractGrantLimitType.maxFunds),
      amounts: createNonEmptyCoinsSchema(),
    }),
    v.object({
      type: v.literal(ContractGrantLimitType.combined),
      callsRemaining: createCallCountSchema(),
      amounts: createNonEmptyCoinsSchema(),
    }),
  ])

const createKeySchema = () =>
  v.pipe(
    v.string(),
    v.nonEmpty('Expected a key'),
    v.check(
      (key) => key === key.trim(),
      'Expected a key without surrounding whitespace',
    ),
  )

const createFilterSchema = () =>
  v.variant('type', [
    v.object({ type: v.literal(ContractGrantFilterType.allowAll) }),
    v.object({
      type: v.literal(ContractGrantFilterType.acceptedKeys),
      keys: v.pipe(
        v.array(createKeySchema()),
        v.nonEmpty('Expected at least one key'),
        v.check(hasNoDuplicates, 'Expected each key once'),
      ),
    }),
    v.object({
      type: v.literal(ContractGrantFilterType.acceptedMessages),
      messages: v.pipe(
        v.array(createContractMessageSchema()),
        v.nonEmpty('Expected at least one message'),
        v.check(hasNoDuplicates, 'Expected each message once'),
      ),
    }),
  ])

const createContractGrantsSchema = () =>
  v.pipe(
    v.array(
      v.object({
        contract: createAddressSchema(),
        limit: createLimitSchema(),
        filter: createFilterSchema(),
      }),
    ),
    v.nonEmpty('Expected at least one grant'),
  )

export const createAuthorizationSchema = () =>
  v.variant('type', [
    v.object({
      type: v.literal(AuthorizationType.generic),
      msgTypeUrl: v.pipe(
        createMsgTypeUrlSchema(),
        v.check(
          (typeUrl) => typeUrl !== MSG_GRANT && typeUrl !== MSG_EXEC,
          'The chain does not allow to authorize MsgGrant or MsgExec',
        ),
      ),
    }),
    v.object({
      type: v.literal(AuthorizationType.contractExecutionCompat),
      grants: createContractGrantsSchema(),
    }),
    v.object({
      type: v.literal(AuthorizationType.contractExecution),
      grants: createContractGrantsSchema(),
    }),
  ])

type ParsedLimit = v.InferOutput<ReturnType<typeof createLimitSchema>>

type ParsedFilter = v.InferOutput<ReturnType<typeof createFilterSchema>>

type ParsedContractGrants = v.InferOutput<
  ReturnType<typeof createContractGrantsSchema>
>

export type ParsedAuthorization = v.InferOutput<
  ReturnType<typeof createAuthorizationSchema>
>

const encodeLimit = (limit: ParsedLimit): EncodedMsg => {
  switch (limit.type) {
    case 'maxCalls':
      return encodeMsg({
        typeUrl: MAX_CALLS_LIMIT,
        aminoType: 'wasm/MaxCallsLimit',
        value: MaxCallsLimit.toBinary({ remaining: limit.remaining }),
        toFields: () => ({ remaining: limit.remaining.toString() }),
        eip712V1UnsupportedReason: HAS_INTEGERS,
      })
    case 'maxFunds':
      return encodeMsg({
        typeUrl: MAX_FUNDS_LIMIT,
        aminoType: 'wasm/MaxFundsLimit',
        value: MaxFundsLimit.toBinary({ amounts: limit.amounts }),
        toFields: () => ({ amounts: limit.amounts }),
      })
    case 'combined':
      return encodeMsg({
        typeUrl: COMBINED_LIMIT,
        aminoType: 'wasm/CombinedLimit',
        value: CombinedLimit.toBinary({
          callsRemaining: limit.callsRemaining,
          amounts: limit.amounts,
        }),
        toFields: () => ({
          calls_remaining: limit.callsRemaining.toString(),
          amounts: limit.amounts,
        }),
        eip712V1UnsupportedReason: HAS_INTEGERS,
      })
  }
}

const encodeAcceptedMessages = (messages: readonly string[]): EncodedMsg => {
  const { toProtoJson, ...encoded } = encodeMsg({
    typeUrl: ACCEPTED_MESSAGES_FILTER,
    value: AcceptedMessagesFilter.toBinary({
      messages: messages.map(utf8ToBytes),
    }),
    toFields: () => ({
      messages: messages.map((message): unknown => JSON.parse(message)),
    }),
    eip712V1UnsupportedReason: 'it has no Amino encoding',
  })

  return messages.every(survivesJsonParsing)
    ? { ...encoded, toProtoJson }
    : encoded
}

const encodeFilter = (filter: ParsedFilter): EncodedMsg => {
  switch (filter.type) {
    case 'allowAll':
      return encodeMsg({
        typeUrl: ALLOW_ALL_FILTER,
        aminoType: 'wasm/AllowAllMessagesFilter',
        value: AllowAllMessagesFilter.toBinary({}),
        toFields: () => ({}),
        eip712V1UnsupportedReason: 'it has a filter without fields',
      })
    case 'acceptedKeys':
      return encodeMsg({
        typeUrl: ACCEPTED_KEYS_FILTER,
        aminoType: 'wasm/AcceptedMessageKeysFilter',
        value: AcceptedMessageKeysFilter.toBinary({ keys: filter.keys }),
        toFields: () => ({ keys: filter.keys }),
      })
    case 'acceptedMessages':
      return encodeAcceptedMessages(filter.messages)
  }
}

const encodeContractGrants = (grants: ParsedContractGrants) => {
  const encoded = grants.map(({ contract, limit, filter }) => ({
    contract,
    limit: encodeLimit(limit),
    filter: encodeFilter(filter),
  }))

  return {
    message: {
      grants: encoded.map(({ contract, limit, filter }) => ({
        contract,
        limit: toProtoAny(limit),
        filter: toProtoAny(filter),
      })),
    },
    params: {
      parts: encoded.flatMap(({ limit, filter }) => [limit, filter]),
      toFields: ({ nest }) => ({
        grants: encoded.map(({ contract, limit, filter }) => ({
          contract,
          limit: nest(limit),
          filter: nest(filter),
        })),
      }),
    } satisfies Pick<EncodeMsgParams, 'parts' | 'toFields'>,
  }
}

export const encodeAuthorization = (
  authorization: ParsedAuthorization,
): EncodedMsg => {
  switch (authorization.type) {
    case 'generic': {
      const { msgTypeUrl: msg } = authorization

      return encodeMsg({
        typeUrl: GENERIC_AUTHORIZATION,
        aminoType: 'cosmos-sdk/GenericAuthorization',
        value: GenericAuthorization.toBinary({ msg }),
        toFields: () => ({ msg }),
      })
    }
    case 'contractExecutionCompat': {
      const { message, params } = encodeContractGrants(authorization.grants)

      return encodeMsg({
        ...params,
        typeUrl: CONTRACT_EXECUTION_COMPAT_AUTHORIZATION,
        aminoType: 'wasmx/ContractExecutionCompatAuthorization',
        value: ContractExecutionCompatAuthorization.toBinary(message),
      })
    }
    case 'contractExecution': {
      const { message, params } = encodeContractGrants(authorization.grants)

      return encodeMsg({
        ...params,
        typeUrl: CONTRACT_EXECUTION_AUTHORIZATION,
        aminoType: 'wasm/ContractExecutionAuthorization',
        value: ContractExecutionAuthorization.toBinary(message),
        eip712V1UnsupportedReason: 'it has a contractExecution authorization',
      })
    }
  }
}
