import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareExecute } from './prepareExecute.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { ExecuteRequest } from './prepareExecute.js'
import type {
  TxResult,
  TxReceipt,
  StrictTxOptions,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type ExecuteError = TxWriteError

export const ExecuteError = TxWriteError

/**
 * Executes a contract as the signer. Resolves once the transaction is in a
 * block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await execute(client, {
 *   contract: 'inj1...',
 *   msg: { deposit: {} },
 *   funds: [{ denom: 'inj', amount: '1.5' }],
 * })
 * ```
 *
 * @throws {@link ExecuteError}
 */
export function execute(
  context: TxContext,
  request: ExecuteRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function execute(
  context: TxContext,
  request: ExecuteRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function execute<Options extends StrictTxOptions<Options>>(
  context: TxContext,
  request: ExecuteRequest,
  options?: Options,
): Promise<TxResult<Options>>
export async function execute(
  context: TxContext,
  request: ExecuteRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareExecute(context, request, options)

  return executeTransaction(context, [msg], options)
}
