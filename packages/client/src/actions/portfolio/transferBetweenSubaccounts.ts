import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import { prepareTransferBetweenSubaccounts } from './prepareTransferBetweenSubaccounts.js'
import type { TxContext } from '../../tx/index.js'
import type { TransferBetweenSubaccountsRequest } from './funds.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type TransferBetweenSubaccountsError = TxWriteError

export const TransferBetweenSubaccountsError = TxWriteError

/**
 * Moves tokens between two subaccounts of the signer. Resolves once the
 * transaction is in a block or, with `confirm: 'broadcast'`, once the node
 * accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await transferBetweenSubaccounts(client, {
 *   sourceSubaccountId: '0x...',
 *   destinationSubaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link TransferBetweenSubaccountsError}
 */
export function transferBetweenSubaccounts(
  context: TxContext,
  request: TransferBetweenSubaccountsRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function transferBetweenSubaccounts(
  context: TxContext,
  request: TransferBetweenSubaccountsRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function transferBetweenSubaccounts(
  context: TxContext,
  request: TransferBetweenSubaccountsRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function transferBetweenSubaccounts(
  context: TxContext,
  request: TransferBetweenSubaccountsRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareTransferBetweenSubaccounts(context, request, options)

  return executeTransaction(context, [msg], options)
}
