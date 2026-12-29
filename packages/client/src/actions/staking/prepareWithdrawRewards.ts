import * as v from 'valibot'
import { MsgWithdrawDelegatorReward } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/distribution/v1beta1/tx_pb'
import { createValidatorAddressSchema } from './schemas.js'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const TYPE_URL = '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward'

export type WithdrawRewardsRequest = {
  /** An `injvaloper1` address. */
  readonly validator: string
}

export type PrepareWithdrawRewardsRequest = WithdrawRewardsRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly delegator?: string
}

const createRequestSchema = () =>
  v.object({
    delegator: v.optional(createAddressSchema()),
    validator: createValidatorAddressSchema(),
  })

export type PrepareWithdrawRewardsError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareWithdrawRewardsError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that withdraws the rewards from a validator without
 * sending it, to batch it with others or to simulate it. Needs no signer when
 * `delegator` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareWithdrawRewards(client, {
 *   delegator: 'inj1...',
 *   validator: 'injvaloper1...',
 * })
 * ```
 *
 * @throws {@link PrepareWithdrawRewardsError}
 */
export const prepareWithdrawRewards = async (
  context: PrepareContext,
  request: PrepareWithdrawRewardsRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { delegator, validator } = validateInput(createRequestSchema(), request)
  const delegatorAddress =
    delegator ??
    (await resolveSignerAddress(context, 'delegator', options?.signal))

  // In the order of the proto fields, which is the one that gets signed.
  const toJson = () => ({
    delegator_address: delegatorAddress,
    validator_address: validator,
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgWithdrawDelegatorReward.toBinary({
      delegatorAddress,
      validatorAddress: validator,
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({
      type: 'cosmos-sdk/MsgWithdrawDelegationReward',
      value: toJson(),
    }),
  }
}
