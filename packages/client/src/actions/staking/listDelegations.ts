import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { toDelegationInfo } from './normalize.js'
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
import type { DelegationInfo } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListDelegationsRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly delegator: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    delegator: createAddressSchema(),
  })

export type ListDelegationsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListDelegationsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists what an account has staked, by validator.
 *
 * @example
 * ```ts
 * const delegations = listDelegations(client, { delegator: 'inj1...' })
 *
 * for await (const { items } of delegations) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListDelegationsError}
 */
export const listDelegations = (
  context: TransportContext,
  request: ListDelegationsRequest,
  options?: RequestOptions,
): Paginated<DelegationInfo> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { delegationResponses, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.delegatorDelegations(
            {
              delegatorAddr: query.delegator,
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(delegationResponses.map(toDelegationInfo), pagination)
    },
    {
      query: {
        ...query,
        method: 'listDelegations',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
