import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareInstantiate } from './prepareInstantiate.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { InstantiateRequest } from './prepareInstantiate.js'
import type {
  TxResult,
  TxReceipt,
  StrictTxOptions,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type InstantiateError = TxWriteError

export const InstantiateError = TxWriteError

/**
 * Instantiates a contract from a stored code as the signer. Resolves once the
 * transaction is in a block or, with `confirm: 'broadcast'`, once the node
 * accepted it.
 *
 * A signer that uses EIP-712 V1 can't sign it, only one that uses V2.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await instantiate(client, {
 *   codeId: 1n,
 *   label: 'counter',
 *   msg: { count: 0 },
 * })
 * ```
 *
 * @throws {@link InstantiateError}
 */
export function instantiate(
  context: TxContext,
  request: InstantiateRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function instantiate(
  context: TxContext,
  request: InstantiateRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function instantiate<Options extends StrictTxOptions<Options>>(
  context: TxContext,
  request: InstantiateRequest,
  options?: Options,
): Promise<TxResult<Options>>
export async function instantiate(
  context: TxContext,
  request: InstantiateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareInstantiate(context, request, options)

  return executeTransaction(context, [msg], options)
}
