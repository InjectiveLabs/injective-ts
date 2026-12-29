import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareMultiSend } from './prepareMultiSend.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { MultiSendRequest } from './prepareMultiSend.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type MultiSendError = TxWriteError

export const MultiSendError = TxWriteError

/**
 * Sends tokens from the signer to several accounts in one message. Resolves once
 * the transaction is in a block or, with `confirm: 'broadcast'`, once the node
 * accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await multiSend(client, {
 *   outputs: [
 *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '1' }] },
 *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '2.5' }] },
 *   ],
 * })
 * ```
 *
 * @throws {@link MultiSendError}
 */
export function multiSend(
  context: TxContext,
  request: MultiSendRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function multiSend(
  context: TxContext,
  request: MultiSendRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function multiSend(
  context: TxContext,
  request: MultiSendRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function multiSend(
  context: TxContext,
  request: MultiSendRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'from', 'sender')

  const msg = await prepareMultiSend(context, request, options)

  return executeTransaction(context, [msg], options)
}
