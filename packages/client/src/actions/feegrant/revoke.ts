import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareRevoke } from './prepareRevoke.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { RevokeAllowanceRequest } from './prepareRevoke.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type RevokeAllowanceError = TxWriteError

export const RevokeAllowanceError = TxWriteError

/**
 * Takes back the fee allowance that the signer gave to an account. Resolves
 * once the transaction is in a block or, with `confirm: 'broadcast'`, once the
 * node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await revoke(client, { grantee: 'inj1...' })
 * ```
 *
 * @throws {@link RevokeAllowanceError}
 */
export function revoke(
  context: TxContext,
  request: RevokeAllowanceRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function revoke(
  context: TxContext,
  request: RevokeAllowanceRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function revoke(
  context: TxContext,
  request: RevokeAllowanceRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function revoke(
  context: TxContext,
  request: RevokeAllowanceRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'granter', 'granter')

  const msg = await prepareRevoke(context, request, options)

  return executeTransaction(context, [msg], options)
}
