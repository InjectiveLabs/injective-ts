import { prepareTransfer, PrepareFundsError } from './funds.js'
import { encodeExternalTransfer } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'
import type { SenderRequest, TransferToSubaccountRequest } from './funds.js'

export type PrepareTransferToSubaccountRequest = TransferToSubaccountRequest &
  SenderRequest

export type PrepareTransferToSubaccountError = PrepareFundsError

export const PrepareTransferToSubaccountError = PrepareFundsError

/**
 * Builds the message of a transfer to a subaccount of any account without
 * sending it, to batch it with others or to simulate it. Needs no signer when
 * `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareTransferToSubaccount(client, {
 *   sender: 'inj1...',
 *   sourceSubaccountId: '0x...',
 *   destinationSubaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link PrepareTransferToSubaccountError}
 */
export const prepareTransferToSubaccount = async (
  context: PrepareContext,
  request: PrepareTransferToSubaccountRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareTransfer(context, {
    options,
    request,
    isExternal: true,
    encode: encodeExternalTransfer,
  })
