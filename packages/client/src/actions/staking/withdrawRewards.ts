import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareWithdrawRewards } from './prepareWithdrawRewards.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { WithdrawRewardsRequest } from './prepareWithdrawRewards.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type WithdrawRewardsError = TxWriteError

export const WithdrawRewardsError = TxWriteError

/**
 * Withdraws the rewards of the signer from a validator. Resolves once the
 * transaction is in a block or, with `confirm: 'broadcast'`, once the node
 * accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await withdrawRewards(client, {
 *   validator: 'injvaloper1...',
 * })
 * ```
 *
 * @throws {@link WithdrawRewardsError}
 */
export function withdrawRewards(
  context: TxContext,
  request: WithdrawRewardsRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function withdrawRewards(
  context: TxContext,
  request: WithdrawRewardsRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function withdrawRewards(
  context: TxContext,
  request: WithdrawRewardsRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function withdrawRewards(
  context: TxContext,
  request: WithdrawRewardsRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'delegator', 'delegator')

  const msg = await prepareWithdrawRewards(context, request, options)

  return executeTransaction(context, [msg], options)
}
