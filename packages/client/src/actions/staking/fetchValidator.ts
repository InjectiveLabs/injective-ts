import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { toValidatorInfo } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createValidatorAddressSchema } from './schemas.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { ValidatorInfo } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchValidatorRequest = {
  /** An `injvaloper1` address. */
  readonly validator: string
}

const createRequestSchema = () =>
  v.object({
    validator: createValidatorAddressSchema(),
  })

export type FetchValidatorError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchValidatorError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches a validator: its status, stake and commission. One that does not
 * exist is a `GrpcTransportError` with the code `NOT_FOUND`.
 *
 * @example
 * ```ts
 * const { tokens, commission } = await fetchValidator(client, {
 *   validator: 'injvaloper1...',
 * })
 * ```
 *
 * @throws {@link FetchValidatorError}
 */
export const fetchValidator = async (
  context: TransportContext,
  request: FetchValidatorRequest,
  options?: RequestOptions,
): Promise<ValidatorInfo> => {
  const input = parseUserInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { validator } = await executeGrpcRead(
    (rpcOptions) =>
      client.validator({ validatorAddr: input.validator }, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  if (!validator) {
    throw new GrpcTransportError(
      `The validator ${input.validator} does not exist`,
      { code: 'NOT_FOUND' },
    )
  }

  return toValidatorInfo(validator)
}
