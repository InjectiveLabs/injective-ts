import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { toBankBalance } from './normalize.js'
import { createDenomSchema } from '../schemas.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { BankBalance } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchBalanceRequest = {
  /** An `inj1` or `0x` address. */
  readonly address: string
  readonly denom: string
}

const createRequestSchema = () =>
  v.object({
    address: createAddressSchema(),
    denom: createDenomSchema(),
  })

export type FetchBalanceError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchBalanceError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches how much an account has of a denom, in base units. It is zero when
 * the account has none.
 *
 * @example
 * ```ts
 * const { amount } = await fetchBalance(client, {
 *   address: 'inj1...',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link FetchBalanceError}
 */
export const fetchBalance = async (
  context: TransportContext,
  request: FetchBalanceRequest,
  options?: RequestOptions,
): Promise<BankBalance> => {
  const input = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { balance } = await executeGrpcRead(
    (rpcOptions) => client.balance(input, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return toBankBalance(balance ?? { denom: input.denom, amount: '0' })
}
