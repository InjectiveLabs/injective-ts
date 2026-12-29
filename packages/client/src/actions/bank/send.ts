import { rejectRole } from '../rejectRole.js'
import { prepareSend } from './prepareSend.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { SendRequest } from './prepareSend.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type SendError = TxWriteError

export const SendError = TxWriteError

/**
 * Sends tokens from the signer to an account. Resolves once the transaction is
 * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await send(client, {
 *   to: 'inj1...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link SendError}
 */
export function send(
  context: TxContext,
  request: SendRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function send(
  context: TxContext,
  request: SendRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function send(
  context: TxContext,
  request: SendRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function send(
  context: TxContext,
  request: SendRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'from', 'sender')

  const msg = await prepareSend(context, request, options)

  return executeTransaction(context, [msg], options)
}
