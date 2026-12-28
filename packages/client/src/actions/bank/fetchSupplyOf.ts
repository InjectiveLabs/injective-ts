import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toBankBalance } from './normalize.js'
import { createDenomSchema } from '../schemas.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { BankBalance } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchSupplyOfRequest = {
  readonly denom: string
}

const createRequestSchema = () =>
  v.object({
    denom: createDenomSchema(),
  })

export type FetchSupplyOfError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSupplyOfError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches the total supply of a denom, in base units.
 *
 * @example
 * ```ts
 * const { amount } = await fetchSupplyOf(client, { denom: 'inj' })
 * ```
 *
 * @throws {@link FetchSupplyOfError}
 */
export const fetchSupplyOf = async (
  context: TransportContext,
  request: FetchSupplyOfRequest,
  options?: RequestOptions,
): Promise<BankBalance> => {
  const { denom } = parseUserInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { amount } = await executeGrpcRead(
    (rpcOptions) => client.supplyOf({ denom }, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return toBankBalance(amount ?? { denom, amount: '0' })
}
