import * as v from 'valibot'
import { resolveContract } from './config.js'
import { decodeResponse } from '../errors/index.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import {
  prepareExecute,
  fetchSmartContractState,
} from '../actions/wasm/index.js'
import type { RfqRequestOptions } from './service.js'
import type {
  EncodedMsg,
  PrepareContext,
  TransportContext,
} from '../types/index.js'

export const SigAuthAction = {
  tpSl: 2,
  /** Only for the server: the contract gives it no meaning. */
  streamAuth: 3,
  signedTrade: 4,
} as const

export type SigAuthAction = (typeof SigAuthAction)[keyof typeof SigAuthAction]

type Delegation = {
  readonly principal: string
  readonly delegate: string
  readonly action: SigAuthAction
}

const NANOS_PER_MS = 1_000_000n

const createStateSchema = () =>
  v.object({
    active: v.boolean(),
    expires_at: v.nullable(v.pipe(v.string(), v.digits(), v.toBigint())),
  })

export const fetchDelegationEnd = async (
  context: TransportContext,
  { action, delegate, principal }: Delegation,
  options?: RfqRequestOptions,
): Promise<number | undefined> => {
  const { network } = context[CLIENT_INTERNAL]
  const answer = await fetchSmartContractState(
    context,
    {
      contract: resolveContract(network, 'sigAuth', options),
      query: {
        get_authorization_state: {
          delegate,
          principal,
          scope: {
            action_id: action,
            consumer: resolveContract(network, 'rfq', options),
          },
        },
      },
    },
    options,
  )
  const { active, expires_at: expiresAt } = decodeResponse(() =>
    v.parse(createStateSchema(), answer),
  )

  if (!active) {
    return undefined
  }

  return expiresAt === null ? Infinity : Number(expiresAt / NANOS_PER_MS)
}

type SigAuthMsg = (terms: {
  readonly delegate: string
  readonly scope: { readonly action_id: number; readonly consumer: string }
}) => object

const prepareSigAuth = (
  context: PrepareContext,
  { action, delegate, principal }: Delegation,
  createMsg: SigAuthMsg,
  options?: RfqRequestOptions,
): Promise<EncodedMsg> => {
  const { network } = context[CLIENT_INTERNAL]
  const consumer = resolveContract(network, 'rfq', options)

  return prepareExecute(
    context,
    {
      sender: principal,
      contract: resolveContract(network, 'sigAuth', options),
      msg: createMsg({ delegate, scope: { action_id: action, consumer } }),
    },
    options,
  )
}

export const prepareDelegation = (
  context: PrepareContext,
  { expiresAt, ...delegation }: Delegation & { readonly expiresAt: Date },
  options?: RfqRequestOptions,
): Promise<EncodedMsg> =>
  prepareSigAuth(
    context,
    delegation,
    ({ scope, delegate }) => ({
      authorize: {
        delegate,
        expires_at: String(BigInt(expiresAt.getTime()) * NANOS_PER_MS),
        scope,
      },
    }),
    options,
  )

/** The contract takes it for one that ended or never was, too. */
export const prepareDelegationRevoke = (
  context: PrepareContext,
  delegation: Delegation,
  options?: RfqRequestOptions,
): Promise<EncodedMsg> =>
  prepareSigAuth(context, delegation, (revoke) => ({ revoke }), options)
