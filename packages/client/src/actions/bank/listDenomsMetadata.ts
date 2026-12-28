import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toDenomMetadata } from './normalize.js'
import { CLIENT_INTERNAL, createPaginated } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  toRawPage,
  toPageRequest,
  createPaginationSchema,
} from '../pagination.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { DenomMetadata } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListDenomsMetadataRequest = PaginationRequest

export type ListDenomsMetadataError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListDenomsMetadataError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists the metadata of every denom that has it.
 *
 * @example
 * ```ts
 * for await (const { items } of listDenomsMetadata(client)) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListDenomsMetadataError}
 */
export const listDenomsMetadata = (
  context: TransportContext,
  request: ListDenomsMetadataRequest = {},
  options?: RequestOptions,
): Paginated<DenomMetadata> => {
  const { cursor, ...query } = parseUserInput(createPaginationSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { metadatas, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.denomsMetadata(
            { pagination: toPageRequest(query, rawCursor) },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(metadatas.map(toDenomMetadata), pagination)
    },
    {
      query: {
        ...query,
        method: 'listDenomsMetadata',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
