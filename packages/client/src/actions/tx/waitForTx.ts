import * as v from 'valibot'
import { createTxHashSchema } from './schemas.js'
import { assertWaitOptions, waitForTransaction } from '../../tx/index.js'
import {
  ChainError,
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  SequenceMismatchError,
} from '../../errors/index.js'
import type {
  TxReceipt,
  TransportContext,
  WaitForTxOptions,
} from '../../types/index.js'

export type WaitForTxRequest = {
  /** 64 hex digits, in any case. */
  readonly hash: string
}

const createRequestSchema = () => v.object({ hash: createTxHashSchema() })

export type WaitForTxError =
  | ChainError
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | SequenceMismatchError

export const WaitForTxError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  SequenceMismatchError,
)

/**
 * Waits until a transaction is in a block. Throws a `ChainError` when it failed
 * there, and a `TimeoutError` when it takes too long. It may still be included
 * after that.
 *
 * @example
 * ```ts
 * const { height } = await waitForTx(client, { hash: txHash })
 * ```
 *
 * @throws {@link WaitForTxError}
 */
export const waitForTx = async (
  context: TransportContext,
  request: WaitForTxRequest,
  options?: WaitForTxOptions,
): Promise<TxReceipt> => {
  const { hash } = parseUserInput(createRequestSchema(), request)

  assertWaitOptions(options)

  return waitForTransaction(context, hash, options)
}
