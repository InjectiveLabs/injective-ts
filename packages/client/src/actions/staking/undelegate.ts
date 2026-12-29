import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareUndelegate } from './prepareUndelegate.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { UndelegateRequest } from './prepareUndelegate.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type UndelegateError = TxWriteError

export const UndelegateError = TxWriteError

/**
 * Unstakes INJ of the signer from a validator. The tokens are back in the bank
 * balance after the unbonding period. Resolves once the transaction is in a
 * block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await undelegate(client, {
 *   validator: 'injvaloper1...',
 *   amount: '1.5',
 * })
 * ```
 *
 * @throws {@link UndelegateError}
 */
export function undelegate(
  context: TxContext,
  request: UndelegateRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function undelegate(
  context: TxContext,
  request: UndelegateRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function undelegate(
  context: TxContext,
  request: UndelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function undelegate(
  context: TxContext,
  request: UndelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'delegator', 'delegator')

  const msg = await prepareUndelegate(context, request, options)

  return executeTransaction(context, [msg], options)
}
