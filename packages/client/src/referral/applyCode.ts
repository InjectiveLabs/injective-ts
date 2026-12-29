import { rejectRole } from '../actions/rejectRole.js'
import { assertTxOptions } from '../actions/schemas.js'
import { send, SendError } from '../actions/tx/index.js'
import { prepareApplyCode } from './prepareApplyCode.js'
import type { ReferralConfigOptions } from './config.js'
import type { ApplyCodeRequest } from './prepareApplyCode.js'
import type {
  TxReceipt,
  IncludedTxOptions,
  SigningClientContext,
} from '../types/index.js'

export type ApplyCodeError = SendError

export const ApplyCodeError = SendError

/**
 * Applies a referral code to the account of the signer. Resolves once the
 * transaction is in a block. An account can only do this once.
 *
 * @example
 * ```ts
 * const { txHash } = await applyCode(client, { code: 'BULLISH' })
 * ```
 *
 * @throws {@link ApplyCodeError}
 */
export const applyCode = async (
  context: SigningClientContext,
  request: ApplyCodeRequest,
  options?: IncludedTxOptions & ReferralConfigOptions,
): Promise<TxReceipt> => {
  assertTxOptions(options)
  rejectRole(request, 'invitee', 'invitee')

  const { config: _config, ...txOptions } = options ?? {}
  const msg = await prepareApplyCode(context, request, options)

  return send(context, msg, txOptions)
}
