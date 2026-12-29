import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/query_pb.client'
import { toFeeGrantRecord } from './decodeAllowance.js'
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
import type { FeeGrantRecord } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListAllowancesByGranterRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly granter: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    granter: createAddressSchema(),
  })

export type ListAllowancesByGranterError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListAllowancesByGranterError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists every fee allowance that an account gave to others.
 *
 * @example
 * ```ts
 * const allowances = listAllowancesByGranter(client, { granter: 'inj1...' })
 *
 * for await (const { items } of allowances) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListAllowancesByGranterError}
 */
export const listAllowancesByGranter = (
  context: TransportContext,
  request: ListAllowancesByGranterRequest,
  options?: RequestOptions,
): Paginated<FeeGrantRecord> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { allowances, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.allowancesByGranter(
            {
              granter: query.granter,
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(allowances.map(toFeeGrantRecord), pagination)
    },
    {
      query: {
        ...query,
        method: 'listAllowancesByGranter',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
