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

export type ListAllowancesRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly grantee: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    grantee: createAddressSchema(),
  })

export type ListAllowancesError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListAllowancesError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists every fee allowance that an account got: who pays its fees, and up to
 * how much.
 *
 * @example
 * ```ts
 * const allowances = listAllowances(client, { grantee: 'inj1...' })
 *
 * for await (const { items } of allowances) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListAllowancesError}
 */
export const listAllowances = (
  context: TransportContext,
  request: ListAllowancesRequest,
  options?: RequestOptions,
): Paginated<FeeGrantRecord> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { allowances, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.allowances(
            {
              grantee: query.grantee,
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
        method: 'listAllowances',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
