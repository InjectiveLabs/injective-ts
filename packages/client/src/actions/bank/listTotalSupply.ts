import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toBankBalance } from './normalize.js'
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
import type { BankBalance } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListTotalSupplyRequest = PaginationRequest

export type ListTotalSupplyError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListTotalSupplyError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists the total supply of every denom, in base units.
 *
 * @example
 * ```ts
 * for await (const { items } of listTotalSupply(client)) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListTotalSupplyError}
 */
export const listTotalSupply = (
  context: TransportContext,
  request: ListTotalSupplyRequest = {},
  options?: RequestOptions,
): Paginated<BankBalance> => {
  const { cursor, ...query } = parseUserInput(createPaginationSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { supply, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.totalSupply(
            { pagination: toPageRequest(query, rawCursor) },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(supply.map(toBankBalance), pagination)
    },
    {
      query: {
        ...query,
        method: 'listTotalSupply',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
