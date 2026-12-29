import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareMigrate } from './prepareMigrate.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { MigrateRequest } from './prepareMigrate.js'
import type {
  TxResult,
  TxReceipt,
  StrictTxOptions,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type MigrateError = TxWriteError

export const MigrateError = TxWriteError

/**
 * Migrates a contract to another code. The signer has to be its admin. Resolves
 * once the transaction is in a block or, with `confirm: 'broadcast'`, once the
 * node accepted it.
 *
 * A signer that uses EIP-712 V1 can't sign it, only one that uses V2.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await migrate(client, {
 *   contract: 'inj1...',
 *   codeId: 2n,
 *   msg: {},
 * })
 * ```
 *
 * @throws {@link MigrateError}
 */
export function migrate(
  context: TxContext,
  request: MigrateRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function migrate(
  context: TxContext,
  request: MigrateRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function migrate<Options extends StrictTxOptions<Options>>(
  context: TxContext,
  request: MigrateRequest,
  options?: Options,
): Promise<TxResult<Options>>
export async function migrate(
  context: TxContext,
  request: MigrateRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareMigrate(context, request, options)

  return executeTransaction(context, [msg], options)
}
