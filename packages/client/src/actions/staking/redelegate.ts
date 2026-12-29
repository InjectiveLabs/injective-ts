import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareRedelegate } from './prepareRedelegate.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { RedelegateRequest } from './prepareRedelegate.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type RedelegateError = TxWriteError

export const RedelegateError = TxWriteError

/**
 * Moves stake of the signer to another validator, without an unbonding period.
 * Resolves once the transaction is in a block or, with `confirm: 'broadcast'`,
 * once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await redelegate(client, {
 *   srcValidator: 'injvaloper1...',
 *   dstValidator: 'injvaloper1...',
 *   amount: '1.5',
 * })
 * ```
 *
 * @throws {@link RedelegateError}
 */
export function redelegate(
  context: TxContext,
  request: RedelegateRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function redelegate(
  context: TxContext,
  request: RedelegateRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function redelegate(
  context: TxContext,
  request: RedelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function redelegate(
  context: TxContext,
  request: RedelegateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'delegator', 'delegator')

  const msg = await prepareRedelegate(context, request, options)

  return executeTransaction(context, [msg], options)
}
