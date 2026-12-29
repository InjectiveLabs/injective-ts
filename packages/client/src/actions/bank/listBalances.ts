import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toBankBalance } from './normalize.js'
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
import type { BankBalance } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListBalancesRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly address: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    address: createAddressSchema(),
  })

export type ListBalancesError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListBalancesError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists everything an account has in its bank balance, in base units.
 *
 * @example
 * ```ts
 * for await (const { items } of listBalances(client, { address: 'inj1...' })) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListBalancesError}
 */
export const listBalances = (
  context: TransportContext,
  request: ListBalancesRequest,
  options?: RequestOptions,
): Paginated<BankBalance> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { balances, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.allBalances(
            {
              address: query.address,
              resolveDenom: false,
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(balances.map(toBankBalance), pagination)
    },
    {
      query: {
        ...query,
        method: 'listBalances',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
