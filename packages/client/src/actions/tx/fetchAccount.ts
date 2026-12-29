import * as v from 'valibot'
import { fetchAccountInfo } from '../../tx/index.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { resolveReadOptions } from '../../transport/index.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type {
  AccountInfo,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type FetchAccountRequest = {
  /** An `inj1` or `0x` address. */
  readonly address: string
}

const createRequestSchema = () =>
  v.object({
    address: createAddressSchema(),
  })

export type FetchAccountError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchAccountError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches the account number, the sequence and the public key of an account. An
 * account that never received anything is a `GrpcTransportError` with the code
 * `NOT_FOUND`, and one that nobody controls, like a module's, is an
 * `UnexpectedResponseError`.
 *
 * @example
 * ```ts
 * const { sequence } = await fetchAccount(client, { address: 'inj1...' })
 * ```
 *
 * @throws {@link FetchAccountError}
 */
export const fetchAccount = async (
  context: TransportContext,
  request: FetchAccountRequest,
  options?: RequestOptions,
): Promise<AccountInfo> => {
  const { address } = validateInput(createRequestSchema(), request)

  const internals = context[CLIENT_INTERNAL]

  return fetchAccountInfo(
    internals.transports.grpc,
    address,
    resolveReadOptions(internals, options),
  )
}
