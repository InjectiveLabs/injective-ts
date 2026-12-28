import type { AmountCoin } from '../amountCoins.js'

export type AuthorizationType =
  | 'generic'
  | 'contractExecution'
  | 'contractExecutionCompat'
  | 'unknown'

export const AuthorizationType = {
  generic: 'generic',
  contractExecution: 'contractExecution',
  contractExecutionCompat: 'contractExecutionCompat',
  unknown: 'unknown',
} as const satisfies Record<AuthorizationType, AuthorizationType>

export type ContractGrantLimitType = 'maxCalls' | 'maxFunds' | 'combined'

export const ContractGrantLimitType = {
  maxCalls: 'maxCalls',
  maxFunds: 'maxFunds',
  combined: 'combined',
} as const satisfies Record<ContractGrantLimitType, ContractGrantLimitType>

export type ContractGrantFilterType =
  | 'allowAll'
  | 'acceptedKeys'
  | 'acceptedMessages'

export const ContractGrantFilterType = {
  allowAll: 'allowAll',
  acceptedKeys: 'acceptedKeys',
  acceptedMessages: 'acceptedMessages',
} as const satisfies Record<ContractGrantFilterType, ContractGrantFilterType>

/** Up to a number of calls, none of which can send funds. */
export type MaxCallsLimit = {
  readonly type: 'maxCalls'
  readonly remaining: bigint
}

/** Any number of calls, until they sent these funds in total. */
export type MaxFundsLimit = {
  readonly type: 'maxFunds'
  readonly amounts: readonly AmountCoin[]
}

/** Until either the calls or the funds are used up. */
export type CombinedLimit = {
  readonly type: 'combined'
  readonly callsRemaining: bigint
  readonly amounts: readonly AmountCoin[]
}

export type ContractGrantLimit = MaxCallsLimit | MaxFundsLimit | CombinedLimit

export type AllowAllFilter = {
  readonly type: 'allowAll'
}

/** Messages with one of these top-level keys, e.g. `swap`. */
export type AcceptedKeysFilter = {
  readonly type: 'acceptedKeys'
  readonly keys: readonly string[]
}

/**
 * Exactly these messages: the chain compares the bytes, so the order of the
 * keys and the whitespace matter. A `string` or `Uint8Array` is JSON, taken as
 * is, and an object is turned into JSON.
 */
export type AcceptedMessagesFilter = {
  readonly type: 'acceptedMessages'
  readonly messages: readonly (string | Uint8Array | Record<string, unknown>)[]
}

/** Exactly these messages, as the JSON texts that the chain compares. */
export type DecodedAcceptedMessagesFilter = {
  readonly type: 'acceptedMessages'
  readonly messages: readonly string[]
}

export type ContractGrantFilter =
  | AllowAllFilter
  | AcceptedKeysFilter
  | AcceptedMessagesFilter

export type DecodedContractGrantFilter =
  | AllowAllFilter
  | AcceptedKeysFilter
  | DecodedAcceptedMessagesFilter

export type ContractGrantInput = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
  readonly limit: ContractGrantLimit
  readonly filter: ContractGrantFilter
}

export type DecodedContractGrant = {
  /** The `inj1` address. */
  readonly contract: string
  /** What is left of it. */
  readonly limit: ContractGrantLimit
  readonly filter: DecodedContractGrantFilter
}

/** Any message of one type, without limits. */
export type GenericAuthorization = {
  readonly type: 'generic'
  /** With the leading slash, e.g. `/cosmos.bank.v1beta1.MsgSend`. */
  readonly msgTypeUrl: string
}

/** `/injective.wasmx.v1.MsgExecuteContractCompat`, for some contracts. */
export type ContractExecutionCompatAuthorization = {
  readonly type: 'contractExecutionCompat'
  readonly grants: readonly ContractGrantInput[]
}

/** `/cosmwasm.wasm.v1.MsgExecuteContract`, for some contracts. */
export type ContractExecutionAuthorization = {
  readonly type: 'contractExecution'
  readonly grants: readonly ContractGrantInput[]
}

export type DecodedContractExecutionCompatAuthorization = {
  readonly type: 'contractExecutionCompat'
  readonly grants: readonly DecodedContractGrant[]
}

export type DecodedContractExecutionAuthorization = {
  readonly type: 'contractExecution'
  readonly grants: readonly DecodedContractGrant[]
}

/** An authorization that the client can't decode. */
export type UnknownAuthorization = {
  readonly type: 'unknown'
  readonly typeUrl: string
  /** The encoded authorization. */
  readonly value: Uint8Array
}

export type AuthorizationInput =
  | GenericAuthorization
  | ContractExecutionCompatAuthorization
  | ContractExecutionAuthorization

export type DecodedAuthorization =
  | GenericAuthorization
  | DecodedContractExecutionCompatAuthorization
  | DecodedContractExecutionAuthorization
  | UnknownAuthorization

export type AuthzGrant = {
  /** The `inj1` address of who gave the authorization. */
  readonly granter: string
  /** The `inj1` address of who can use it. */
  readonly grantee: string
  readonly authorization: DecodedAuthorization
  /** Absent when it does not expire. */
  readonly expiration?: Date
}
