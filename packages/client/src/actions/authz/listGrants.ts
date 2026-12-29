import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/query_pb.client'
import { toAuthzGrant } from './decodeAuthorization.js'
import { createMsgTypeUrlSchema } from '../grantSchemas.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { CLIENT_INTERNAL, createPaginated } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  toRawPage,
  toPageRequest,
  createPaginationSchema,
} from '../pagination.js'
import {
  isNotFound,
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

export type ListGrantsRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly granter: string
  /** An `inj1` or `0x` address. */
  readonly grantee: string
  /** Only the authorization of this message type, when there is one. */
  readonly msgTypeUrl?: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    granter: createAddressSchema(),
    grantee: createAddressSchema(),
    msgTypeUrl: v.optional(createMsgTypeUrlSchema()),
  })

export type ListGrantsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListGrantsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

const MISSING_GRANT = /authorization not found|no authorization found/i

const isMissingGrant = (error: unknown): boolean =>
  isNotFound(error) ||
  (error instanceof GrpcTransportError &&
    error.status === undefined &&
    MISSING_GRANT.test(error.message))

/**
 * Lists what an account can do on behalf of another one. It has no items when
 * nothing is authorized, or not the `msgTypeUrl` that was asked for.
 *
 * @example
 * ```ts
 * const grants = listGrants(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 * })
 *
 * for await (const { items } of grants) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListGrantsError}
 */
export const listGrants = (
  context: TransportContext,
  request: ListGrantsRequest,
  options?: RequestOptions,
): Paginated<AuthzGrant> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  const { granter, grantee, msgTypeUrl = '' } = query

  const fetchGrants = (rawCursor?: string) =>
    executeGrpcRead(
      (rpcOptions) =>
        client.grants(
          {
            granter,
            grantee,
            msgTypeUrl,
            pagination: toPageRequest(query, rawCursor),
          },
          rpcOptions,
        ).response,
      resolveReadOptions(internals, options),
    )

  return createPaginated(
    async (rawCursor) => {
      try {
        const { grants, pagination } = await fetchGrants(rawCursor)

        return toRawPage(
          grants.map((grant) => toAuthzGrant({ ...grant, granter, grantee })),
          pagination,
        )
      } catch (error) {
        if (msgTypeUrl && isMissingGrant(error)) {
          return { items: [] }
        }

        throw error
      }
    },
    {
      query: {
        ...query,
        method: 'listGrants',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
