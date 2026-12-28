import * as v from 'valibot'
import { createTxHashSchema } from './schemas.js'
import { fetchTxReceipt } from '../../tx/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
} from '../../errors/index.js'
import type {
  TxReceipt,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type FetchTxRequest = {
  /** 64 hex digits, in any case. */
  readonly hash: string
}

const createRequestSchema = () => v.object({ hash: createTxHashSchema() })

export type FetchTxError = TimeoutError | ValidationError | GrpcTransportError

export const FetchTxError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
)

/**
 * Fetches a transaction that is in a block, whether it succeeded or not: check
 * `code`. Any other is a `GrpcTransportError` with the code `NOT_FOUND`.
 *
 * @example
 * ```ts
 * const { code, height } = await fetchTx(client, { hash: txHash })
 * ```
 *
 * @throws {@link FetchTxError}
 */
export const fetchTx = async (
  context: TransportContext,
  request: FetchTxRequest,
  options?: RequestOptions,
): Promise<TxReceipt> => {
  const { hash } = parseUserInput(createRequestSchema(), request)

  return fetchTxReceipt(context, hash, options)
}
