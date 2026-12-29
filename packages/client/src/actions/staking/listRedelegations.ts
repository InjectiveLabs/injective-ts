import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { toRedelegationInfo } from './normalize.js'
import { createValidatorAddressSchema } from './schemas.js'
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
import type { RedelegationInfo } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListRedelegationsRequest = PaginationRequest & {
  /** An `inj1` or `0x` address. */
  readonly delegator: string
  /** The `injvaloper1` address that the tokens left. */
  readonly srcValidator?: string
  /** The `injvaloper1` address that the tokens went to. */
  readonly dstValidator?: string
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    delegator: createAddressSchema(),
    srcValidator: v.optional(createValidatorAddressSchema()),
    dstValidator: v.optional(createValidatorAddressSchema()),
  })

export type ListRedelegationsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListRedelegationsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists the stake that an account moved between validators and that can't be
 * moved again yet. A page filtered by validator may have fewer items than
 * `limit`, or none, before the last one.
 *
 * @example
 * ```ts
 * const redelegations = listRedelegations(client, {
 *   delegator: 'inj1...',
 * })
 *
 * for await (const { items } of redelegations) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListRedelegationsError}
 */
export const listRedelegations = (
  context: TransportContext,
  request: ListRedelegationsRequest,
  options?: RequestOptions,
): Paginated<RedelegationInfo> => {
  const { cursor, ...query } = validateInput(createRequestSchema(), request)
  const { delegator, srcValidator, dstValidator } = query
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { redelegationResponses, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.redelegations(
            {
              delegatorAddr: delegator,
              srcValidatorAddr: '',
              dstValidatorAddr: '',
              pagination: toPageRequest(query, rawCursor),
            },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )
      // The node ignores one validator without the other, and fails instead of
      // returning nothing when there is no redelegation between both.
      const items = redelegationResponses
        .map(toRedelegationInfo)
        .filter(
          (item) =>
            (!srcValidator || item.srcValidator === srcValidator) &&
            (!dstValidator || item.dstValidator === dstValidator),
        )

      return toRawPage(items, pagination)
    },
    {
      query: {
        ...query,
        method: 'listRedelegations',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
