import { rejectRole } from '../context.js'
import { assertTxOptions } from '../schemas.js'
import { prepareCancelUnbonding } from './prepareCancelUnbonding.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { CancelUnbondingRequest } from './prepareCancelUnbonding.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type CancelUnbondingError = TxWriteError

export const CancelUnbondingError = TxWriteError

/**
 * Stakes INJ of the signer again with the validator it is unbonding from.
 * Resolves once the transaction is in a block or, with `confirm: 'broadcast'`,
 * once the node accepted it.
 *
 * The `creationHeight` is the one of an entry of `listUnbondingDelegations`. A
 * signer that uses EIP-712 V1 can't sign it, only one that uses V2.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await cancelUnbonding(client, {
 *   validator: 'injvaloper1...',
 *   amount: '1.5',
 *   creationHeight: 100_000n,
 * })
 * ```
 *
 * @throws {@link CancelUnbondingError}
 */
export function cancelUnbonding(
  context: TxContext,
  request: CancelUnbondingRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function cancelUnbonding(
  context: TxContext,
  request: CancelUnbondingRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function cancelUnbonding(
  context: TxContext,
  request: CancelUnbondingRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function cancelUnbonding(
  context: TxContext,
  request: CancelUnbondingRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'delegator', 'delegator')

  const msg = await prepareCancelUnbonding(context, request, options)

  return executeTransaction(context, [msg], options)
}
