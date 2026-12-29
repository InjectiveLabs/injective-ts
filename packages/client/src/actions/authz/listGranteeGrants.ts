import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/query_pb.client'
import { toAuthzGrant } from './decodeAuthorization.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { CLIENT_INTERNAL, createPaginated } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  toRawPage,
  toPageRequest,
  createPaginationSchema,
} from '../pagination.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { AuthzGrant } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListGranteeGrantsRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly grantee: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    grantee: createAddressSchema(),
  })

export type ListGranteeGrantsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListGranteeGrantsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists every authorization that an account got from others.
 *
 * @example
 * ```ts
 * const grants = listGranteeGrants(client, { grantee: 'inj1...' })
 *
 * for await (const { items } of grants) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListGranteeGrantsError}
 */
export const listGranteeGrants = (
  context: TransportContext,
  request: ListGranteeGrantsRequest,
  options?: RequestOptions,
): Paginated<AuthzGrant> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { grants, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.granteeGrants(
            {
              grantee: query.grantee,
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(grants.map(toAuthzGrant), pagination)
    },
    {
      query: {
        ...query,
        method: 'listGranteeGrants',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
