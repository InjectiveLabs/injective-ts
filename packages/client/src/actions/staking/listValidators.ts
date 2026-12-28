import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { BondStatus } from './types.js'
import { toValidatorInfo } from './normalize.js'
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
import type { ValidatorInfo } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListValidatorsRequest = PaginationRequest & {
  readonly status?: Exclude<BondStatus, 'unspecified'>
}

const createRequestSchema = () =>
  v.object({
    ...createPaginationSchema().entries,
    status: v.optional(
      v.picklist([
        BondStatus.unbonded,
        BondStatus.unbonding,
        BondStatus.bonded,
      ]),
    ),
  })

export type ListValidatorsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListValidatorsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists the validators, of any status unless `status` is given.
 *
 * @example
 * ```ts
 * const validators = listValidators(client, { status: 'bonded' })
 *
 * for await (const { items } of validators) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListValidatorsError}
 */
export const listValidators = (
  context: TransportContext,
  request: ListValidatorsRequest = {},
  options?: RequestOptions,
): Paginated<ValidatorInfo> => {
  const { cursor, ...query } = parseUserInput(createRequestSchema(), request)
  const status = query.status ? `BOND_STATUS_${query.status.toUpperCase()}` : ''
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  return createPaginated(
    async (rawCursor) => {
      const { validators, pagination } = await executeGrpcRead(
        (rpcOptions) =>
          client.validators(
            { status, pagination: toPageRequest(query, rawCursor) },
            rpcOptions,
          ).response,
        resolveReadOptions(internals, options),
      )

      return toRawPage(validators.map(toValidatorInfo), pagination)
    },
    {
      query: {
        ...query,
        method: 'listValidators',
        chainId: internals.network.chainId,
      },
    },
  ).from(cursor)
}
