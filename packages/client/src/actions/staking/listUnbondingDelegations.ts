import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { toUnbondingDelegationInfo } from './normalize.js'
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
import type { UnbondingDelegationInfo } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListUnbondingDelegationsRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly delegator: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    delegator: createAddressSchema(),
  })

export type ListUnbondingDelegationsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListUnbondingDelegationsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists what an account is unstaking, by validator.
 *
 * @example
 * ```ts
 * const unbondings = listUnbondingDelegations(client, {
 *   delegator: 'inj1...',
 * })
 *
 * for await (const { items } of unbondings) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListUnbondingDelegationsError}
 */
export const listUnbondingDelegations = (
  context: TransportContext,
  request: ListUnbondingDelegationsRequest,
  options?: RequestOptions,
): Paginated<UnbondingDelegationInfo> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { unbondingResponses, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.delegatorUnbondingDelegations(
            {
              delegatorAddr: query.delegator,
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(
        unbondingResponses.map(toUnbondingDelegationInfo),
        pagination,
      )
    },
    {
      query: {
        ...query,
        method: 'listUnbondingDelegations',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
