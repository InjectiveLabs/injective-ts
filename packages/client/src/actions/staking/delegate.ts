import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareDelegate } from './prepareDelegate.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { DelegateRequest } from './prepareDelegate.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type DelegateError = TxWriteError

export const DelegateError = TxWriteError

/**
 * Stakes INJ of the signer with a validator. Resolves once the transaction is
 * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await delegate(client, {
 *   validator: 'injvaloper1...',
 *   amount: '1.5',
 * })
 * ```
 *
 * @throws {@link DelegateError}
 */
export function delegate(
  context: TxContext,
  request: DelegateRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function delegate(
  context: TxContext,
  request: DelegateRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function delegate(
  context: TxContext,
  request: DelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function delegate(
  context: TxContext,
  request: DelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'delegator', 'delegator')

  const msg = await prepareDelegate(context, request, options)

  return executeTransaction(context, [msg], options)
}
