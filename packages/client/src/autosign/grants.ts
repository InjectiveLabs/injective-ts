import * as v from 'valibot'
import { normalizeAddress } from '../encoding/address.js'
import { createAddressSchema } from '../actions/schemas.js'
import { invalid, parseUserInput } from '../errors/index.js'
import { prepareRevoke, listGranterGrants } from '../actions/authz/index.js'
import { createContractMessageSchema } from '../actions/authz/contractMessage.js'
import { createAuthorizationSchema } from '../actions/authz/encodeAuthorization.js'
import {
  createGrantDurationSchema,
  createRenewThresholdSchema,
} from './schemas.js'
import type { PrepareContext } from '../actions/context.js'
import type {
  EncodedMsg,
  RequestOptions,
  InjectiveAddress,
  TransportContext,
} from '../types/index.js'
import type {
  AmountCoin,
  AuthzGrant,
  AuthorizationInput,
  ContractGrantInput,
  ContractGrantLimit,
  ContractGrantFilter,
  DecodedAuthorization,
  DecodedContractGrant,
  UnknownAuthorization,
  AcceptedMessagesFilter,
  DecodedContractGrantFilter,
} from '../actions/authz/index.js'

const DAY_IN_SECONDS = 24n * 3600n
const MS_PER_SECOND = 1_000

export const DEFAULT_GRANT_DURATION_SECONDS = 90n * DAY_IN_SECONDS
export const DEFAULT_RENEW_THRESHOLD_SECONDS = 30n * DAY_IN_SECONDS

export const EXECUTE_CONTRACT = '/cosmwasm.wasm.v1.MsgExecuteContract'
export const EXECUTE_CONTRACT_COMPAT =
  '/injective.wasmx.v1.MsgExecuteContractCompat'

export type AutosignGrantSpec = {
  /**
   * Who can use it: an `inj1` or `0x` address, e.g. of a contract. Defaults to
   * the session's.
   */
  readonly grantee?: string
  /**
   * The chain keeps one authorization per message type and grantee, so put every
   * contract in the same one.
   */
  readonly authorization: AuthorizationInput
}

/** Why it has to be granted: there is none, or the current one ends soon. */
export type GrantReason = 'missing' | 'expiring'

export const GrantReason = {
  missing: 'missing',
  expiring: 'expiring',
} as const satisfies Record<GrantReason, GrantReason>

export type ResolvedGrantSpec = {
  readonly granter: InjectiveAddress
  readonly grantee: InjectiveAddress
  readonly msgTypeUrl: string
  readonly authorization: AuthorizationInput
  readonly reason: GrantReason
  /** When it would end, if granted now. */
  readonly expiration: Date
}

export type DiffGrantsRequest = {
  /** The primary wallet: an `inj1` or `0x` address. */
  readonly granter: string
  /** An `inj1` or `0x` address. */
  readonly sessionAddress: string
  readonly required: readonly AutosignGrantSpec[]
  /** What the granter authorized so far. */
  readonly existing: readonly AuthzGrant[]
  /** In milliseconds since the epoch. Defaults to the current time. */
  readonly now?: number
  /** Defaults to 90 days. */
  readonly grantDurationSeconds?: bigint
  /** Defaults to 30 days. */
  readonly renewThresholdSeconds?: bigint
}

export type GrantPlan = {
  /** What to grant, including what ends soon. */
  readonly missing: readonly ResolvedGrantSpec[]
  /** The current grants that match, including those that end soon. */
  readonly active: readonly AuthzGrant[]
  /** Something is not granted at all. */
  readonly needsSetup: boolean
  /** Something that is granted ends soon. */
  readonly needsRenewal: boolean
  /**
   * When the first of them ends. Absent when something is missing, or when none
   * of them ends.
   */
  readonly expiresAt?: Date
}

export type PrepareRevokesRequest = {
  /** The primary wallet: an `inj1` or `0x` address. */
  readonly granter: string
  /** An `inj1` or `0x` address. */
  readonly sessionAddress: string
  readonly grants: readonly AutosignGrantSpec[]
}

const isGrant = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'authorization' in value

const createGrantSpecSchema = () =>
  v.object({
    grantee: v.optional(createAddressSchema()),
    authorization: createAuthorizationSchema(),
  })

export const createGrantSpecsSchema = () =>
  v.pipe(
    v.array(createGrantSpecSchema()),
    v.nonEmpty('Expected at least one grant'),
  )

const createDiffRequestSchema = () =>
  v.object({
    granter: createAddressSchema(),
    sessionAddress: createAddressSchema(),
    required: createGrantSpecsSchema(),
    existing: v.array(v.custom<AuthzGrant>(isGrant, 'Expected a grant')),
    now: v.optional(v.pipe(v.number(), v.finite()), () => Date.now()),
    grantDurationSeconds: v.optional(
      createGrantDurationSchema(),
      DEFAULT_GRANT_DURATION_SECONDS,
    ),
    renewThresholdSeconds: v.optional(
      createRenewThresholdSchema(),
      DEFAULT_RENEW_THRESHOLD_SECONDS,
    ),
  })

const createRevokesRequestSchema = () =>
  v.object({
    granter: createAddressSchema(),
    sessionAddress: createAddressSchema(),
    grants: v.array(createGrantSpecSchema()),
  })

export const toMsgTypeUrl = (authorization: AuthorizationInput): string => {
  switch (authorization.type) {
    case 'generic':
      return authorization.msgTypeUrl
    case 'contractExecution':
      return EXECUTE_CONTRACT
    case 'contractExecutionCompat':
      return EXECUTE_CONTRACT_COMPAT
  }
}

export const assertOneGrantPerSlot = (
  path: string,
  specs: readonly AutosignGrantSpec[],
  sessionAddress = '',
): void => {
  const slots = specs.map(
    ({ authorization, grantee }) =>
      `${grantee === undefined ? sessionAddress : normalizeAddress(grantee)} ` +
      toMsgTypeUrl(authorization),
  )
  const duplicate = slots.findIndex(
    (slot, index) => slots.indexOf(slot) !== index,
  )

  if (duplicate !== -1) {
    throw invalid(
      `${path}.${duplicate}`,
      'Expected one authorization per message type and grantee, because the ' +
        'chain only keeps the last one',
    )
  }
}

/** What the chain, and a timestamp in JSON, support. */
const MAX_EXPIRY = Date.parse('9999-12-31T23:59:59.999Z')

export const toExpiration = (
  now: number,
  grantDurationSeconds: bigint,
): Date => {
  const expiry = now + Number(grantDurationSeconds) * MS_PER_SECOND

  if (expiry > MAX_EXPIRY) {
    throw invalid(
      'grantDurationSeconds',
      'Expected the grants to end before the year 10000',
    )
  }

  return new Date(expiry)
}

const isPartOf = (left: bigint, granted: bigint): boolean =>
  left > 0n && left <= granted

const matchesAmounts = (
  live: readonly AmountCoin[],
  required: readonly AmountCoin[],
): boolean =>
  live.length === required.length &&
  required.every(({ denom, amount }) =>
    live.some((coin) => coin.denom === denom && isPartOf(coin.amount, amount)),
  )

const matchesLimit = (
  live: ContractGrantLimit,
  required: ContractGrantLimit,
): boolean => {
  switch (required.type) {
    case 'maxCalls':
      return (
        live.type === 'maxCalls' && isPartOf(live.remaining, required.remaining)
      )
    case 'maxFunds':
      return (
        live.type === 'maxFunds' &&
        matchesAmounts(live.amounts, required.amounts)
      )
    case 'combined':
      return (
        live.type === 'combined' &&
        isPartOf(live.callsRemaining, required.callsRemaining) &&
        matchesAmounts(live.amounts, required.amounts)
      )
  }
}

const haveSameItems = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  left.every((item) => right.includes(item)) &&
  right.every((item) => left.includes(item))

const toJsonTexts = ({ messages }: AcceptedMessagesFilter): string[] =>
  parseUserInput(v.array(createContractMessageSchema()), messages)

const matchesFilter = (
  live: DecodedContractGrantFilter,
  required: ContractGrantFilter,
): boolean => {
  switch (required.type) {
    case 'allowAll':
      return live.type === 'allowAll'
    case 'acceptedKeys':
      return (
        live.type === 'acceptedKeys' && haveSameItems(live.keys, required.keys)
      )
    case 'acceptedMessages':
      return (
        live.type === 'acceptedMessages' &&
        haveSameItems(live.messages, toJsonTexts(required))
      )
  }
}

const matchesContractGrant = (
  live: DecodedContractGrant,
  required: ContractGrantInput,
): boolean =>
  normalizeAddress(live.contract) === normalizeAddress(required.contract) &&
  matchesLimit(live.limit, required.limit) &&
  matchesFilter(live.filter, required.filter)

const pairOneToOne = <Left, Right>(
  left: readonly Left[],
  right: readonly Right[],
  matches: (left: Left, right: Right) => boolean,
): boolean => {
  const pairs = new Map<number, Right>()

  const findPair = (item: Right, tried: Set<number>): boolean =>
    left.some((candidate, index) => {
      if (tried.has(index) || !matches(candidate, item)) {
        return false
      }

      tried.add(index)

      const paired = pairs.get(index)

      if (paired !== undefined && !findPair(paired, tried)) {
        return false
      }

      pairs.set(index, item)

      return true
    })

  return (
    left.length === right.length &&
    right.every((item) => findPair(item, new Set()))
  )
}

const matchesAuthorization = (
  live: DecodedAuthorization,
  required: AuthorizationInput,
): boolean => {
  if (live.type === 'unknown') {
    return false
  }

  if (live.type === 'generic' || required.type === 'generic') {
    return (
      live.type === 'generic' &&
      required.type === 'generic' &&
      live.msgTypeUrl === required.msgTypeUrl
    )
  }

  return (
    live.type === required.type &&
    pairOneToOne(live.grants, required.grants, matchesContractGrant)
  )
}

type KnownGrant = AuthzGrant & {
  readonly authorization: Exclude<DecodedAuthorization, UnknownAuthorization>
}

const isKnownAuthorization = (grant: AuthzGrant): grant is KnownGrant =>
  grant.authorization.type !== 'unknown'

export const isGrantFor = (grant: AuthzGrant, msgTypeUrl: string): boolean =>
  isKnownAuthorization(grant) &&
  toMsgTypeUrl(grant.authorization) === msgTypeUrl

export const toExpiry = ({ expiration }: AuthzGrant): number =>
  expiration?.getTime() ?? Infinity

/**
 * Compares the grants that a session needs to those that the primary wallet
 * gave. A contract grant still matches when part of its limit was used, but not
 * once it is used up or when it allows more than what is required.
 *
 * @example
 * ```ts
 * const { missing, needsSetup } = diffGrants({
 *   granter: 'inj1...',
 *   sessionAddress: 'inj1...',
 *   existing,
 *   required: [
 *     {
 *       authorization: {
 *         type: 'generic',
 *         msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
 *       },
 *     },
 *   ],
 * })
 * ```
 *
 * @throws `ValidationError`
 */
export const diffGrants = (request: DiffGrantsRequest): GrantPlan => {
  const {
    now,
    granter,
    existing,
    sessionAddress,
    grantDurationSeconds,
    renewThresholdSeconds,
  } = parseUserInput(createDiffRequestSchema(), request)
  const { required } = request

  assertOneGrantPerSlot('required', required, sessionAddress)

  const renewFrom = now + Number(renewThresholdSeconds) * MS_PER_SECOND
  const expiration = toExpiration(now, grantDurationSeconds)

  const planned = required.map(({ authorization, ...input }) => {
    const spec = {
      authorization,
      msgTypeUrl: toMsgTypeUrl(authorization),
      grantee: normalizeAddress(input.grantee ?? sessionAddress),
    }
    const active = existing.find(
      (grant) =>
        grant.granter === granter &&
        grant.grantee === spec.grantee &&
        toExpiry(grant) > now &&
        matchesAuthorization(grant.authorization, authorization),
    )
    const reason: GrantReason | undefined = !active
      ? 'missing'
      : toExpiry(active) > renewFrom
        ? undefined
        : 'expiring'

    return { spec, active, reason }
  })

  const missing = planned.flatMap(({ spec, reason }) =>
    reason ? [{ ...spec, granter, reason, expiration }] : [],
  )
  const active = planned.flatMap((entry) => entry.active ?? [])
  const needsSetup = missing.some(({ reason }) => reason === 'missing')
  const expiresAt = Math.min(...active.map(toExpiry))

  return {
    active,
    missing,
    needsSetup,
    needsRenewal: missing.some(({ reason }) => reason === 'expiring'),
    ...(!needsSetup &&
      Number.isFinite(expiresAt) && { expiresAt: new Date(expiresAt) }),
  }
}

export type RevokeTarget = {
  readonly grantee: InjectiveAddress
  readonly msgTypeUrl: string
}

export const findRevocable = (
  live: readonly AuthzGrant[],
  required: readonly AutosignGrantSpec[],
  sessionAddress: InjectiveAddress,
): RevokeTarget[] => {
  const others = required.flatMap(({ grantee, authorization }) =>
    grantee === undefined
      ? []
      : [
          {
            grantee: normalizeAddress(grantee),
            msgTypeUrl: toMsgTypeUrl(authorization),
          },
        ],
  )

  return live
    .filter(isKnownAuthorization)
    .map(({ grantee, authorization }) => ({
      grantee: normalizeAddress(grantee),
      msgTypeUrl: toMsgTypeUrl(authorization),
    }))
    .filter(
      ({ grantee, msgTypeUrl }) =>
        grantee === sessionAddress ||
        others.some(
          (other) =>
            other.grantee === grantee && other.msgTypeUrl === msgTypeUrl,
        ),
    )
}

export const encodeRevokes = (
  context: PrepareContext,
  granter: InjectiveAddress,
  targets: readonly RevokeTarget[],
): Promise<EncodedMsg[]> => {
  const unique = new Map(
    targets.map((target) => [`${target.grantee} ${target.msgTypeUrl}`, target]),
  )

  return Promise.all(
    [...unique.values()].map((target) =>
      prepareRevoke(context, { ...target, granter }),
    ),
  )
}

/**
 * Builds the messages that take back the grants of a session. The chain rejects
 * all of them when one was never granted.
 *
 * @example
 * ```ts
 * const msgs = await prepareRevokes(client, {
 *   granter: 'inj1...',
 *   sessionAddress: 'inj1...',
 *   grants,
 * })
 * ```
 *
 * @throws `PrepareRevokesError`
 */
export const prepareRevokes = async (
  context: PrepareContext,
  request: PrepareRevokesRequest,
): Promise<EncodedMsg[]> => {
  const { granter, sessionAddress } = parseUserInput(
    createRevokesRequestSchema(),
    request,
  )

  return encodeRevokes(
    context,
    granter,
    request.grants.map(({ authorization, grantee = sessionAddress }) => ({
      grantee: normalizeAddress(grantee),
      msgTypeUrl: toMsgTypeUrl(authorization),
    })),
  )
}

export const fetchGranterGrants = async (
  context: TransportContext,
  granter: string,
  options?: RequestOptions,
): Promise<readonly AuthzGrant[]> => {
  const grants: AuthzGrant[] = []

  for await (const { items } of listGranterGrants(
    context,
    { granter },
    options,
  )) {
    grants.push(...items)
  }

  return grants
}
