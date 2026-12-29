import * as v from 'valibot'
import { assertTxOptions } from '../schemas.js'
import { createNonEmptyBytesSchema } from './schemas.js'
import { sendPreparedTransaction } from '../../tx/index.js'
import {
  ChainError,
  SignerError,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  MempoolFullError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { TxReceipt, BroadcastHandle } from '../../types/index.js'
import type {
  TxContext,
  SendPreparedOptions,
  SendPreparedRequest,
} from '../../tx/index.js'

const createRequestSchema = () =>
  v.object({
    txBytes: createNonEmptyBytesSchema('The transaction is empty'),
    accountNumber: v.optional(v.pipe(v.bigint(), v.minValue(0n))),
    feePayerSignature: v.optional(
      createNonEmptyBytesSchema('The signature of the fee payer is empty'),
    ),
  })

export type SendPreparedError =
  | ChainError
  | SignerError
  | TimeoutError
  | ValidationError
  | MempoolFullError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | SequenceMismatchError
  | AutosignNotReadyError
  | AmbiguousBroadcastError
  | UnexpectedResponseError

export const SendPreparedError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  SignerError,
  TimeoutError,
  ValidationError,
  MempoolFullError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
)

/**
 * Signs and sends a transaction that a backend prepared, exactly as it is and
 * exactly once: with the wallet or, with `signWith: 'session'`, with the local
 * key of `autosign`. Resolves once it is in a block or, with
 * `confirm: 'broadcast'`, once the node accepted it.
 *
 * Needs a `cosmos-direct` signer. The messages are not checked: only pass on
 * what comes from a backend you trust.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await sendPrepared(
 *   client,
 *   { txBytes, feePayerSignature },
 *   { signWith: 'session' },
 * )
 * ```
 *
 * @throws {@link SendPreparedError}
 */
export function sendPrepared(
  context: TxContext,
  request: SendPreparedRequest,
  options?: SendPreparedOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function sendPrepared(
  context: TxContext,
  request: SendPreparedRequest,
  options: SendPreparedOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function sendPrepared(
  context: TxContext,
  request: SendPreparedRequest,
  options?: SendPreparedOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function sendPrepared(
  context: TxContext,
  request: SendPreparedRequest,
  options?: SendPreparedOptions,
): Promise<TxReceipt | BroadcastHandle> {
  const prepared = validateInput(createRequestSchema(), request)

  assertTxOptions(options)

  return sendPreparedTransaction(context, prepared, options)
}
