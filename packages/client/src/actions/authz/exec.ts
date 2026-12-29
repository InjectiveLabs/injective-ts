import { rejectRole } from '../rejectRole.js'
import { prepareExec } from './prepareExec.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { ExecRequest } from './prepareExec.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type ExecError = TxWriteError

export const ExecError = TxWriteError

/**
 * Sends messages on behalf of the accounts that authorized the signer. Either
 * all of them take effect or none does. Resolves once the transaction is in a
 * block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const msg = encodeProtoMsg({
 *   type: MsgSend,
 *   message: { fromAddress, toAddress, amount: [{ denom, amount: '1' }] },
 * })
 * const { txHash } = await exec(client, { msgs: msg })
 * ```
 *
 * @throws {@link ExecError}
 */
export function exec(
  context: TxContext,
  request: ExecRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function exec(
  context: TxContext,
  request: ExecRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function exec(
  context: TxContext,
  request: ExecRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function exec(
  context: TxContext,
  request: ExecRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'grantee', 'grantee')

  const msg = await prepareExec(context, request, options)

  return executeTransaction(context, [msg], options)
}
