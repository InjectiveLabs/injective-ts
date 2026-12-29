import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/query_pb.client'
import { toDelegationInfo } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createValidatorAddressSchema } from './schemas.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  isNotFound,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { DelegationInfo } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDelegationRequest = {
  /** An `inj1` or `0x` address. */
  readonly delegator: string
  /** An `injvaloper1` address. */
  readonly validator: string
}

const createRequestSchema = () =>
  v.object({
    delegator: createAddressSchema(),
    validator: createValidatorAddressSchema(),
  })

export type FetchDelegationError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchDelegationError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches what an account has staked with a validator. It is `undefined` when
 * the account has nothing staked with it.
 *
 * @example
 * ```ts
 * const delegation = await fetchDelegation(client, {
 *   delegator: 'inj1...',
 *   validator: 'injvaloper1...',
 * })
 * ```
 *
 * @throws {@link FetchDelegationError}
 */
export const fetchDelegation = async (
  context: TransportContext,
  request: FetchDelegationRequest,
  options?: RequestOptions,
): Promise<DelegationInfo | undefined> => {
  const { delegator, validator } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)

  try {
    const { delegationResponse } = await executeGrpcRead(
      (rpcOptions) =>
        client.delegation(
          { delegatorAddr: delegator, validatorAddr: validator },
          rpcOptions,
        ).response,
      resolveReadOptions(internals, options),
    )

    return delegationResponse && toDelegationInfo(delegationResponse)
  } catch (error) {
    if (isNotFound(error)) {
      return undefined
    }

    throw error
  }
}
