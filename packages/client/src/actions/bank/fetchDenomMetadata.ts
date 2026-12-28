import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toDenomMetadata } from './normalize.js'
import { createDenomSchema } from '../schemas.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
} from '../../errors/index.js'
import type { DenomMetadata } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDenomMetadataRequest = {
  readonly denom: string
}

const createRequestSchema = () =>
  v.object({
    denom: createDenomSchema(),
  })

export type FetchDenomMetadataError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError

export const FetchDenomMetadataError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
)

/**
 * Fetches the name, symbol and decimals of a denom. A denom without metadata
 * is a `GrpcTransportError` with the code `NOT_FOUND`.
 *
 * @example
 * ```ts
 * const { symbol, decimals } = await fetchDenomMetadata(client, {
 *   denom: 'peggy0xdAC17F958D2ee523a2206206994597C13D831ec7',
 * })
 * ```
 *
 * @throws {@link FetchDenomMetadataError}
 */
export const fetchDenomMetadata = async (
  context: TransportContext,
  request: FetchDenomMetadataRequest,
  options?: RequestOptions,
): Promise<DenomMetadata> => {
  const { denom } = parseUserInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { metadata } = await executeGrpcRead(
    (rpcOptions) => client.denomMetadata({ denom }, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  if (!metadata) {
    throw new GrpcTransportError(`The denom ${denom} has no metadata`, {
      code: 'NOT_FOUND',
    })
  }

  return toDenomMetadata(metadata)
}
