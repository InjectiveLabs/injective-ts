import * as v from 'valibot'
import { resolveContract } from './config.js'
import { createCodeSchema } from './schemas.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import { prepareExecute, PrepareExecuteError } from '../actions/wasm/index.js'
import type { ReferralConfigOptions } from './config.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../types/index.js'

export type ApplyCodeRequest = {
  readonly code: string
}

export type PrepareApplyCodeRequest = ApplyCodeRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly invitee?: string
}

const createRequestSchema = () =>
  v.object({
    code: createCodeSchema(),
    invitee: v.optional(createAddressSchema()),
  })

export type PrepareApplyCodeError = PrepareExecuteError

export const PrepareApplyCodeError = PrepareExecuteError

/**
 * Builds the message that applies a referral code without sending it, to batch it
 * with others or to simulate it. Needs no signer when `invitee` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareApplyCode(client, { code: 'BULLISH' })
 * ```
 *
 * @throws {@link PrepareApplyCodeError}
 */
export const prepareApplyCode = async (
  context: PrepareContext,
  request: PrepareApplyCodeRequest,
  options?: RequestOptions & ReferralConfigOptions,
): Promise<EncodedMsg> => {
  const { code, invitee } = validateInput(createRequestSchema(), request)

  return prepareExecute(
    context,
    {
      sender: invitee,
      msg: { register_invitee: { code } },
      contract: resolveContract(context[CLIENT_INTERNAL].network, options),
    },
    options,
  )
}
