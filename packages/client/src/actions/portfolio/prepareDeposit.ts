import { prepareFunds, PrepareFundsError } from './funds.js'
import { encodeDeposit } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'
import type { SenderRequest, SubaccountFundsRequest } from './funds.js'

export type DepositRequest = SubaccountFundsRequest

export type PrepareDepositRequest = DepositRequest & SenderRequest

export type PrepareDepositError = PrepareFundsError

export const PrepareDepositError = PrepareFundsError

/**
 * Builds the message of a deposit from the bank balance to a subaccount without
 * sending it, to batch it with others or to simulate it. Needs no signer when
 * `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareDeposit(client, {
 *   sender: 'inj1...',
 *   subaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link PrepareDepositError}
 */
export const prepareDeposit = async (
  context: PrepareContext,
  request: PrepareDepositRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareFunds(context, {
    options,
    request,
    encode: encodeDeposit,
  })
