import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareDeposit } from './prepareDeposit.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { DepositRequest } from './prepareDeposit.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type DepositError = TxWriteError

export const DepositError = TxWriteError

/**
 * Moves tokens from the bank balance of the signer to one of its subaccounts.
 * Resolves once the transaction is in a block or, with `confirm: 'broadcast'`,
 * once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await deposit(client, {
 *   subaccountId: '0x...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link DepositError}
 */
export function deposit(
  context: TxContext,
  request: DepositRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function deposit(
  context: TxContext,
  request: DepositRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function deposit(
  context: TxContext,
  request: DepositRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function deposit(
  context: TxContext,
  request: DepositRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareDeposit(context, request, options)

  return executeTransaction(context, [msg], options)
}
