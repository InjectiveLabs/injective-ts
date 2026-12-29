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
import type { RequestOptions, TransportContext } from '../types/index.js'

export type FetchCodeRequest = {
  /** Who refers others: an `inj1` or `0x` address. */
  readonly referrer: string
}

const createRequestSchema = () => v.object({ referrer: createAddressSchema() })

const createAnswerSchema = () => v.nullable(v.object({ code: v.string() }))

export type FetchCodeError = FetchSmartContractStateError

export const FetchCodeError = FetchSmartContractStateError

/**
 * Fetches the referral code of an account, or `undefined` when it has none.
 *
 * @example
 * ```ts
 * const code = await fetchCode(client, { referrer: 'inj1...' })
 * ```
 *
 * @throws {@link FetchCodeError}
 */
export const fetchCode = async (
  context: TransportContext,
  request: FetchCodeRequest,
  options?: RequestOptions & ReferralConfigOptions,
): Promise<string | undefined> => {
  const { referrer } = validateInput(createRequestSchema(), request)
  const answer = await fetchSmartContractState(
    context,
    {
      query: { get_code_by_referrer: { referrer } },
      contract: resolveContract(context[CLIENT_INTERNAL].network, options),
    },
    options,
  )
  const { output, success } = v.safeParse(createAnswerSchema(), answer)

  if (!success) {
    throw new UnexpectedResponseError('The contract sent an unknown code')
  }

  return output?.code
}
