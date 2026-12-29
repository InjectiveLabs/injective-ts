import { bytesToUtf8 } from '@noble/hashes/utils'
import { MsgExecuteContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { normalizeAddress } from '../encoding/address.js'
import { toAmountCoins } from '../actions/amountCoins.js'
import { validateMsgBatch } from '../actions/tx/schemas.js'
import {
  toExpiry,
  isGrantFor,
  EXECUTE_CONTRACT,
  EXECUTE_CONTRACT_COMPAT,
} from './grants.js'
import type { EncodedMsg } from '../types/index.js'
import type { TxMsgs } from '../actions/tx/index.js'
import type {
  AmountCoin,
  AuthzGrant,
  ContractGrantLimit,
  DecodedContractGrant,
  DecodedContractGrantFilter,
} from '../actions/authz/index.js'

export type AutosignEligibility =
  | { readonly eligible: true }
  | {
      readonly eligible: false
      /** The message types that no active grant covers. */
      readonly ineligibleTypeUrls: readonly string[]
      readonly reason: string
    }

export type GrantSpending = {
  readonly eligibility: AutosignEligibility
  readonly remaining: readonly AuthzGrant[]
}

type Execution = {
  readonly contract: string
  readonly msg: string
  readonly funds: readonly AmountCoin[]
}

type Covered<Next> =
  | { readonly status: 'exhausted' }
  | { readonly status: 'remaining'; readonly next: Next }

type Spending<Next> = { readonly status: 'notCovered' } | Covered<Next>

const NOT_COVERED = { status: 'notCovered' } as const
const EXHAUSTED = { status: 'exhausted' } as const

const remainingWith = <Next>(next: Next): Covered<Next> => ({
  next,
  status: 'remaining',
})

const COMPAT_COIN = /^(\d+)([a-z][\w/:.-]{2,127})$/i

const parseCompatFunds = (funds: string): AmountCoin[] =>
  funds === '' || funds === '0'
    ? []
    : funds.split(',').map((coin) => {
        const [, amount, denom] = COMPAT_COIN.exec(coin) ?? []

        if (amount === undefined || denom === undefined) {
          throw new TypeError(`Invalid coin: ${coin}`)
        }

        return { denom, amount: BigInt(amount) }
      })

const decodeExecution = ({
  value,
  typeUrl,
}: EncodedMsg): Execution | undefined => {
  try {
    if (typeUrl === EXECUTE_CONTRACT_COMPAT) {
      const { msg, funds, contract } =
        MsgExecuteContractCompat.fromBinary(value)

      return { msg, contract, funds: parseCompatFunds(funds) }
    }

    if (typeUrl === EXECUTE_CONTRACT) {
      const { msg, funds, contract } = MsgExecuteContract.fromBinary(value)

      return {
        contract,
        funds: toAmountCoins(funds),
        msg: bytesToUtf8(msg),
      }
    }

    return undefined
  } catch {
    return undefined
  }
}

const isWithin = (
  funds: readonly AmountCoin[],
  amounts: readonly AmountCoin[],
): boolean =>
  funds.every(({ denom, amount }) =>
    amounts.some((coin) => coin.denom === denom && coin.amount >= amount),
  )

const subtract = (
  amounts: readonly AmountCoin[],
  funds: readonly AmountCoin[],
): AmountCoin[] =>
  amounts
    .map(({ denom, amount }) => ({
      denom,
      amount:
        amount - (funds.find((coin) => coin.denom === denom)?.amount ?? 0n),
    }))
    .filter(({ amount }) => amount > 0n)

const spendLimit = (
  limit: ContractGrantLimit,
  funds: readonly AmountCoin[],
): Spending<ContractGrantLimit> => {
  if (limit.type === 'maxCalls') {
    const { type, remaining } = limit

    if (remaining <= 0n || funds.length > 0) {
      return NOT_COVERED
    }

    return remaining === 1n
      ? EXHAUSTED
      : remainingWith({ type, remaining: remaining - 1n })
  }

  if (!isWithin(funds, limit.amounts)) {
    return NOT_COVERED
  }

  const amounts = subtract(limit.amounts, funds)

  if (limit.type === 'maxFunds') {
    return amounts.length === 0
      ? EXHAUSTED
      : remainingWith({ type: limit.type, amounts })
  }

  const { type, callsRemaining } = limit

  if (callsRemaining <= 0n) {
    return NOT_COVERED
  }

  return callsRemaining === 1n || amounts.length === 0
    ? EXHAUSTED
    : remainingWith({ type, amounts, callsRemaining: callsRemaining - 1n })
}

const parseJson = (json: string): { readonly value: unknown } | undefined => {
  try {
    return { value: JSON.parse(json) }
  } catch {
    return undefined
  }
}

const acceptsMessage = (
  filter: DecodedContractGrantFilter,
  msg: string,
): boolean => {
  const parsed = parseJson(msg)

  if (!parsed) {
    return false
  }

  switch (filter.type) {
    case 'allowAll':
      return true
    case 'acceptedKeys': {
      const { value } = parsed

      if (typeof value !== 'object' || !value || Array.isArray(value)) {
        return false
      }

      const [key, ...others] = Object.keys(value)

      // The chain rejects messages with several top-level keys.
      return (
        key !== undefined && others.length === 0 && filter.keys.includes(key)
      )
    }
    case 'acceptedMessages':
      return filter.messages.includes(msg)
  }
}

const replaceSpent = <Item>(
  items: readonly Item[],
  index: number,
  spent: Covered<Item>,
): Item[] => [
  ...items.slice(0, index),
  ...(spent.status === 'remaining' ? [spent.next] : []),
  ...items.slice(index + 1),
]

const spendContractGrant = (
  grant: DecodedContractGrant,
  { msg, funds, contract }: Execution,
): Spending<DecodedContractGrant> => {
  if (grant.contract !== contract || !acceptsMessage(grant.filter, msg)) {
    return NOT_COVERED
  }

  const spent = spendLimit(grant.limit, funds)

  return spent.status === 'remaining'
    ? remainingWith({ ...grant, limit: spent.next })
    : spent
}

const spendContractGrants = (
  grants: readonly DecodedContractGrant[],
  execution: Execution,
): Spending<readonly DecodedContractGrant[]> => {
  for (const [index, grant] of grants.entries()) {
    const spent = spendContractGrant(grant, execution)

    if (spent.status !== 'notCovered') {
      const next = replaceSpent(grants, index, spent)

      return next.length === 0 ? EXHAUSTED : remainingWith(next)
    }
  }

  return NOT_COVERED
}

const spendGrant = (
  grant: AuthzGrant,
  msg: EncodedMsg,
): Spending<AuthzGrant> => {
  const { authorization } = grant

  if (authorization.type === 'generic') {
    return remainingWith(grant)
  }

  const execution = decodeExecution(msg)

  if (authorization.type === 'unknown' || !execution) {
    return NOT_COVERED
  }

  const spent = spendContractGrants(authorization.grants, execution)

  return spent.status === 'remaining'
    ? remainingWith({
        ...grant,
        authorization: { ...authorization, grants: spent.next },
      })
    : spent
}

const describeGap = (typeUrl: string, hasGrant: boolean): string =>
  hasGrant
    ? `The grant for ${typeUrl} does not cover its contract, message or funds`
    : `There is no active grant for ${typeUrl}`

/** The chain runs the messages in order, so each one uses up the grants. */
export const spendGrants = (
  msgs: readonly EncodedMsg[],
  grants: readonly AuthzGrant[],
  sessionAddress: string,
  now: number,
): GrantSpending => {
  const gaps = new Map<string, string>()
  let remaining = grants

  for (const msg of msgs) {
    const { typeUrl } = msg
    const index = remaining.findIndex(
      (grant) =>
        grant.grantee === sessionAddress &&
        toExpiry(grant) > now &&
        isGrantFor(grant, typeUrl),
    )
    const grant = remaining[index]
    const spent = grant ? spendGrant(grant, msg) : NOT_COVERED

    if (spent.status === 'notCovered') {
      gaps.set(typeUrl, describeGap(typeUrl, grant !== undefined))
    } else {
      remaining = replaceSpent(remaining, index, spent)
    }
  }

  return {
    remaining,
    eligibility:
      gaps.size === 0
        ? { eligible: true }
        : {
            eligible: false,
            ineligibleTypeUrls: [...gaps.keys()],
            reason: [...gaps.values()].join('. '),
          },
  }
}

/**
 * Tells whether a session can send the messages, which takes a grant for each
 * of them. For a contract grant, the contract, the message, the funds and what
 * is left of the limit have to match too.
 *
 * @example
 * ```ts
 * const result = checkMsgsEligibility([msg], grants, 'inj1...')
 *
 * if (!result.eligible) {
 *   console.log(result.reason)
 * }
 * ```
 * @throws `ValidationError` if any message is invalid.
 */
export const checkMsgsEligibility = (
  msgs: TxMsgs,
  activeGrants: readonly AuthzGrant[],
  sessionAddress: string,
  /** In milliseconds since the epoch. */
  now: number = Date.now(),
): AutosignEligibility =>
  spendGrants(
    Array.isArray(msgs) && msgs.length === 0 ? [] : validateMsgBatch(msgs),
    activeGrants,
    normalizeAddress(sessionAddress),
    now,
  ).eligibility
