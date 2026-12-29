import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareGrant } from './prepareGrant.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { GrantAllowanceRequest } from './prepareGrant.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type GrantAllowanceError = TxWriteError

export const GrantAllowanceError = TxWriteError

/**
 * Lets an account pay its fees with the funds of the signer. The chain refuses
 * it while that account has another allowance from the signer: revoke it first.
 * Resolves once the transaction is in a block or, with `confirm: 'broadcast'`,
 * once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await grant(client, {
 *   grantee: 'inj1...',
 *   allowance: {
 *     type: 'basic',
 *     spendLimit: [{ denom: 'inj', amount: 10n ** 18n }],
 *     expiration: new Date('2030-01-01'),
 *   },
 * })
 * ```
 *
 * @throws {@link GrantAllowanceError}
 */
export function grant(
  context: TxContext,
  request: GrantAllowanceRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function grant(
  context: TxContext,
  request: GrantAllowanceRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function grant(
  context: TxContext,
  request: GrantAllowanceRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function grant(
  context: TxContext,
  request: GrantAllowanceRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'granter', 'granter')

  const msg = await prepareGrant(context, request, options)

  return executeTransaction(context, [msg], options)
}
