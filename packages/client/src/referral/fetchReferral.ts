import * as v from 'valibot'
import { resolveContract } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { UnexpectedResponseError } from '../errors/index.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  fetchSmartContractState,
  FetchSmartContractStateError,
} from '../actions/wasm/index.js'
import type { ReferralConfigOptions } from './config.js'
import type {
  RequestOptions,
  InjectiveAddress,
  TransportContext,
} from '../types/index.js'

export type FetchReferralRequest = {
  /** Who was referred: an `inj1` or `0x` address. */
  readonly address: string
}

export type Referral = {
  readonly code: string
  readonly referrer: InjectiveAddress
}

const createRequestSchema = () => v.object({ address: createAddressSchema() })

const createAnswerSchema = () =>
  v.nullable(v.object({ code: v.string(), referrer: createAddressSchema() }))

export type FetchReferralError = FetchSmartContractStateError

export const FetchReferralError = FetchSmartContractStateError

/**
 * Fetches the code that an account applied and whose it is, or `undefined` when
 * it applied none.
 *
 * @example
 * ```ts
 * const applied = await fetchReferral(client, { address: 'inj1...' })
 * ```
 *
 * @throws {@link FetchReferralError}
 */
export const fetchReferral = async (
  context: TransportContext,
  request: FetchReferralRequest,
  options?: RequestOptions & ReferralConfigOptions,
): Promise<Referral | undefined> => {
  const { address } = validateInput(createRequestSchema(), request)
  const answer = await fetchSmartContractState(
    context,
    {
      query: { get_referral: { invitee: address } },
      contract: resolveContract(context[CLIENT_INTERNAL].network, options),
    },
    options,
  )
  const { output, success } = v.safeParse(createAnswerSchema(), answer)

  if (!success) {
    throw new UnexpectedResponseError('The contract sent an unknown referral')
  }

  return output ?? undefined
}
