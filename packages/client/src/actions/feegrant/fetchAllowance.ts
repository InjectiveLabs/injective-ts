import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/query_pb.client'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { toFeeGrantRecord } from './decodeAllowance.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { FeeGrantRecord } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchAllowanceRequest = {
  /** Who pays the fees: an `inj1` or `0x` address. */
  readonly granter: string
  /** Whose fees are paid: an `inj1` or `0x` address. */
  readonly grantee: string
}

const createRequestSchema = () =>
  v.object({
    granter: createAddressSchema(),
    grantee: createAddressSchema(),
  })

export type FetchAllowanceError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchAllowanceError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/** The chain answers with `INTERNAL` when there is no allowance. */
const isMissingAllowance = (error: unknown): boolean =>
  error instanceof GrpcTransportError &&
  error.status === undefined &&
  (error.code === 'INTERNAL' || error.code === 'NOT_FOUND') &&
  /not found/i.test(error.message)

/**
 * Fetches the fee allowance that an account got from another one, or
 * `undefined` when there is none.
 *
 * @example
 * ```ts
 * const record = await fetchAllowance(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 * })
 * ```
 *
 * @throws {@link FetchAllowanceError}
 */
export const fetchAllowance = async (
  context: TransportContext,
  request: FetchAllowanceRequest,
  options?: RequestOptions,
): Promise<FeeGrantRecord | undefined> => {
  const query = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  try {
    const { allowance } = await executeGrpcRead(
      (rpcOptions) => client.allowance(query, rpcOptions).response,
      resolveReadOptions(internals, options),
    )

    return allowance && toFeeGrantRecord(allowance)
  } catch (error) {
    if (isMissingAllowance(error)) {
      return undefined
    }

    throw error
  }
}
