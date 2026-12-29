import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/distribution/v1beta1/query_pb.client'
import { toDecCoinAmount } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createValidatorAddressSchema } from './schemas.js'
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
import type { RewardsInfo } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchRewardsRequest = {
  /** An `inj1` or `0x` address. */
  readonly delegator: string
  /** An `injvaloper1` address. Defaults to every validator. */
  readonly validator?: string
}

const createRequestSchema = () =>
  v.object({
    delegator: createAddressSchema(),
    validator: v.optional(createValidatorAddressSchema()),
  })

export type FetchRewardsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchRewardsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches the staking rewards that an account can withdraw, from one validator
 * or from all of them. An account without a delegation to the given `validator`
 * is a `GrpcTransportError`.
 *
 * @example
 * ```ts
 * const { total, byValidator } = await fetchRewards(client, {
 *   delegator: 'inj1...',
 * })
 * ```
 *
 * @throws {@link FetchRewardsError}
 */
export const fetchRewards = async (
  context: TransportContext,
  request: FetchRewardsRequest,
  options?: RequestOptions,
): Promise<RewardsInfo> => {
  const { delegator, validator } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const readOptions = resolveReadOptions(internals, options)

  if (validator) {
    const response = await executeGrpcRead(
      (rpcOptions) =>
        client.delegationRewards(
          { delegatorAddress: delegator, validatorAddress: validator },
          rpcOptions,
        ).response,
      readOptions,
    )
    const rewards = response.rewards.map(toDecCoinAmount)

    return { total: rewards, byValidator: [{ validator, rewards }] }
  }

  const { total, rewards } = await executeGrpcRead(
    (rpcOptions) =>
      client.delegationTotalRewards({ delegatorAddress: delegator }, rpcOptions)
        .response,
    readOptions,
  )

  return {
    total: total.map(toDecCoinAmount),
    byValidator: rewards.map(({ reward, validatorAddress }) => ({
      validator: validatorAddress,
      rewards: reward.map(toDecCoinAmount),
    })),
  }
}
