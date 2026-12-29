import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareRevoke } from './prepareRevoke.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { RevokeAuthorizationRequest } from './prepareRevoke.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type RevokeAuthorizationError = TxWriteError

export const RevokeAuthorizationError = TxWriteError

/**
 * Takes back what the signer allowed an account to do with a message type.
 * Resolves once the transaction is in a block or, with `confirm: 'broadcast'`,
 * once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await revoke(client, {
 *   grantee: 'inj1...',
 *   msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
 * })
 * ```
 *
 * @throws {@link RevokeAuthorizationError}
 */
export function revoke(
  context: TxContext,
  request: RevokeAuthorizationRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function revoke(
  context: TxContext,
  request: RevokeAuthorizationRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function revoke(
  context: TxContext,
  request: RevokeAuthorizationRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function revoke(
  context: TxContext,
  request: RevokeAuthorizationRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'granter', 'granter')

  const msg = await prepareRevoke(context, request, options)

  return executeTransaction(context, [msg], options)
}
