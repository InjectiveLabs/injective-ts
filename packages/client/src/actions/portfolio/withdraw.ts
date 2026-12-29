import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareWithdraw } from './prepareWithdraw.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { WithdrawRequest } from './prepareWithdraw.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type WithdrawError = TxWriteError

export const WithdrawError = TxWriteError

/**
 * Moves tokens from a subaccount of the signer to its bank balance. Resolves
 * once the transaction is in a block or, with `confirm: 'broadcast'`, once the
 * node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await withdraw(client, {
 *   subaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link WithdrawError}
 */
export function withdraw(
  context: TxContext,
  request: WithdrawRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function withdraw(
  context: TxContext,
  request: WithdrawRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function withdraw(
  context: TxContext,
  request: WithdrawRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function withdraw(
  context: TxContext,
  request: WithdrawRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareWithdraw(context, request, options)

  return executeTransaction(context, [msg], options)
}
