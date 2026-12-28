import { prepareFunds, PrepareFundsError } from './funds.js'
import { encodeWithdraw } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'
import type { SenderRequest, SubaccountFundsRequest } from './funds.js'

export type WithdrawRequest = SubaccountFundsRequest

export type PrepareWithdrawRequest = WithdrawRequest & SenderRequest

export type PrepareWithdrawError = PrepareFundsError

export const PrepareWithdrawError = PrepareFundsError

/**
 * Builds the message of a withdrawal from a subaccount to the bank balance
 * without sending it, to batch it with others or to simulate it. Needs no
 * signer when `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareWithdraw(client, {
 *   sender: 'inj1...',
 *   subaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link PrepareWithdrawError}
 */
export const prepareWithdraw = async (
  context: PrepareContext,
  request: PrepareWithdrawRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareFunds(context, {
    options,
    request,
    encode: encodeWithdraw,
  })
