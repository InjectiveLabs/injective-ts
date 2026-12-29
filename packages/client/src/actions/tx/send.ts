import { assertTxOptions } from '../schemas.js'
import { validateMsgBatch } from './schemas.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxMsgs } from './schemas.js'
import type { TxContext } from '../../tx/index.js'
import type {
  TxResult,
  TxReceipt,
  StrictTxOptions,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type SendError = TxWriteError

export const SendError = TxWriteError

/**
 * Signs and sends the messages as one transaction: either all of them take
 * effect or none does. Resolves once it is in a block or, with
 * `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await send(client, [msg1, msg2])
 * ```
 *
 * @throws {@link SendError}
 */
export function send(
  context: TxContext,
  msgs: TxMsgs,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function send(
  context: TxContext,
  msgs: TxMsgs,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function send<Options extends StrictTxOptions<Options>>(
  context: TxContext,
  msgs: TxMsgs,
  options?: Options,
): Promise<TxResult<Options>>
export async function send(
  context: TxContext,
  msgs: TxMsgs,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  const batch = validateMsgBatch(msgs)

  assertTxOptions(options)

  return executeTransaction(context, batch, options)
}
