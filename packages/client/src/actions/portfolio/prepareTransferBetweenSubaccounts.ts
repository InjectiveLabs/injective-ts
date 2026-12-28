import { prepareTransfer, PrepareFundsError } from './funds.js'
import { encodeSubaccountTransfer } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'
import type {
  SenderRequest,
  TransferBetweenSubaccountsRequest,
} from './funds.js'

export type PrepareTransferBetweenSubaccountsRequest =
  TransferBetweenSubaccountsRequest & SenderRequest

export type PrepareTransferBetweenSubaccountsError = PrepareFundsError

export const PrepareTransferBetweenSubaccountsError = PrepareFundsError

/**
 * Builds the message of a transfer between two subaccounts of an account
 * without sending it, to batch it with others or to simulate it. Needs no
 * signer when `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareTransferBetweenSubaccounts(client, {
 *   sender: 'inj1...',
 *   sourceSubaccountId: '0x...',
 *   destinationSubaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link PrepareTransferBetweenSubaccountsError}
 */
export const prepareTransferBetweenSubaccounts = async (
  context: PrepareContext,
  request: PrepareTransferBetweenSubaccountsRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareTransfer(context, {
    options,
    request,
    isExternal: false,
    encode: encodeSubaccountTransfer,
  })
