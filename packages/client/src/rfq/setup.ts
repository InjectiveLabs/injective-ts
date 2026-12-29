import * as v from 'valibot'
import { RfqFeature } from './setupTypes.js'
import { resolveContract } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { listGrants } from '../actions/authz/index.js'
import { SigAuthAction, fetchDelegationEnd } from './sigAuth.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  createGrantDurationSchema,
  createRenewThresholdSchema,
} from '../autosign/schemas.js'
import {
  diffGrants,
  toExpiration,
  EXECUTE_CONTRACT_COMPAT,
  DEFAULT_GRANT_DURATION_SECONDS,
  DEFAULT_RENEW_THRESHOLD_SECONDS,
} from '../autosign/grants.js'
import type { RfqRequestOptions } from './service.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type { AutosignGrantSpec } from '../autosign/index.js'
import type { RfqSetupItem, RfqDelegationItem } from './setupTypes.js'
import type { InjectiveAddress, TransportContext } from '../types/index.js'

/**
 * What a session needs to trade and to cancel take-profit and stop-loss orders,
 * for the `grants` of `autosign`. It is not limited to one contract.
 */
export const rfqSessionGrants: readonly AutosignGrantSpec[] = [
  {
    authorization: {
      type: 'generic',
      msgTypeUrl: EXECUTE_CONTRACT_COMPAT,
    },
  },
]

const TRADE_GRANTS = [
  '/cosmos.bank.v1beta1.MsgSend',
  '/injective.exchange.v2.MsgPrivilegedExecuteContract',
] as const

const FEATURE_GRANTS: Readonly<Record<RfqFeature, readonly string[]>> = {
  trade: TRADE_GRANTS,
  tpSl: TRADE_GRANTS,
  signedTrade: TRADE_GRANTS,
  streamAuth: [],
  otherSubaccounts: ['/injective.exchange.v2.MsgWithdraw'],
  orderbookFallback: ['/injective.exchange.v2.MsgBatchUpdateOrders'],
}

const MS_PER_SECOND = 1_000

export type SetupRequest = {
  readonly features: readonly RfqFeature[]
  /** The address of the session, when it has to sign for the trader. */
  readonly sessionAddress?: string
  /** How long before their end to renew grants. Defaults to 30 days. */
  readonly renewThresholdSeconds?: bigint
}

type SetupQuery = {
  readonly trader: InjectiveAddress
  readonly features: readonly RfqFeature[]
  readonly sessionAddress?: InjectiveAddress | undefined
  readonly renewThresholdSeconds: bigint
}

export type SetupPlan = {
  readonly missing: readonly RfqSetupItem[]
  readonly expiresAt?: Date
}

const createSetupRequestSchema = () =>
  v.object({
    trader: v.optional(createAddressSchema()),
    sessionAddress: v.optional(createAddressSchema()),
    features: v.pipe(
      v.array(v.picklist(Object.values(RfqFeature))),
      v.nonEmpty('Expected at least one feature'),
    ),
    grantDurationSeconds: v.optional(
      createGrantDurationSchema(),
      DEFAULT_GRANT_DURATION_SECONDS,
    ),
    renewThresholdSeconds: v.optional(
      createRenewThresholdSchema(),
      DEFAULT_RENEW_THRESHOLD_SECONDS,
    ),
  })

export const resolveSetupRequest = (request: SetupRequest) => {
  const setup = validateInput(createSetupRequestSchema(), request)

  return {
    ...setup,
    expiration: toExpiration(Date.now(), setup.grantDurationSeconds),
  }
}

const listAllGrants = async (
  context: TransportContext,
  granter: string,
  grantee: string,
  options?: RfqRequestOptions,
): Promise<AuthzGrant[]> => {
  const grants: AuthzGrant[] = []

  for await (const { items } of listGrants(
    context,
    { granter, grantee },
    options,
  )) {
    grants.push(...items)
  }

  return grants
}

const planDelegation = async (
  context: TransportContext,
  item: Omit<RfqDelegationItem, 'reason'>,
  { trader, renewThresholdSeconds }: SetupQuery,
  options?: RfqRequestOptions,
) => {
  const now = Date.now()
  const end = await fetchDelegationEnd(
    context,
    {
      principal: trader,
      delegate: item.delegate,
      action: SigAuthAction[item.feature],
    },
    options,
  )

  if (end === undefined || end <= now) {
    return { item: { ...item, reason: 'missing' } as const }
  }

  return end > now + Number(renewThresholdSeconds) * MS_PER_SECOND
    ? { end }
    : { end, item: { ...item, reason: 'expiring' } as const }
}

export const planSetup = async (
  context: TransportContext,
  query: SetupQuery,
  options?: RfqRequestOptions,
): Promise<SetupPlan> => {
  const { trader, features, sessionAddress, renewThresholdSeconds } = query
  const contract = resolveContract(
    context[CLIENT_INTERNAL].network,
    'rfq',
    options,
  )
  const msgTypeUrls = [
    ...new Set(features.flatMap((feature) => FEATURE_GRANTS[feature])),
  ]
  const delegated = [...new Set(features)].filter(
    (feature): feature is keyof typeof SigAuthAction =>
      feature in SigAuthAction,
  )
  const [existing, delegations] = await Promise.all([
    msgTypeUrls.length > 0
      ? listAllGrants(context, trader, contract, options)
      : [],
    Promise.all(
      sessionAddress
        ? delegated.map((feature) =>
            planDelegation(
              context,
              { feature, type: 'delegation', delegate: sessionAddress },
              query,
              options,
            ),
          )
        : [],
    ),
  ])
  const plan =
    msgTypeUrls.length > 0
      ? diffGrants({
          existing,
          granter: trader,
          renewThresholdSeconds,
          sessionAddress: contract,
          required: msgTypeUrls.map((msgTypeUrl) => ({
            authorization: { type: 'generic', msgTypeUrl },
          })),
        })
      : { active: [], missing: [] }
  const expiresAt = Math.min(
    ...plan.active.map(({ expiration }) => expiration?.getTime() ?? Infinity),
    ...delegations.map(({ end = Infinity }) => end),
  )

  return {
    missing: [
      ...plan.missing.map(({ reason, grantee, msgTypeUrl }) => ({
        type: 'grant' as const,
        reason,
        grantee,
        msgTypeUrl,
      })),
      ...delegations.flatMap(({ item }) => item ?? []),
    ],
    ...(Number.isFinite(expiresAt) && { expiresAt: new Date(expiresAt) }),
  }
}
