import * as v from 'valibot'
import { MsgCancelUnbondingDelegation } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import { isValidAmount, INVALID_AMOUNT } from '../bank/coins.js'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  toStakeCoin,
  createStakeEntries,
  createValidatorAddressSchema,
} from './schemas.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { StakeRequest } from './schemas.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const TYPE_URL = '/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation'
const MAX_INT64 = 2n ** 63n - 1n

export type CancelUnbondingRequest = StakeRequest & {
  /** An `injvaloper1` address. */
  readonly validator: string
  /** The one of the unbonding entry to cancel. */
  readonly creationHeight: bigint
}

export type PrepareCancelUnbondingRequest = CancelUnbondingRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly delegator?: string
}

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createStakeEntries(),
      delegator: v.optional(createAddressSchema()),
      validator: createValidatorAddressSchema(),
      creationHeight: v.pipe(v.bigint(), v.minValue(1n), v.maxValue(MAX_INT64)),
    }),
    v.forward(
      v.check((stake) => isValidAmount(stake), INVALID_AMOUNT),
      ['amount'],
    ),
  )

export type PrepareCancelUnbondingError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareCancelUnbondingError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that cancels the unbonding of INJ without sending it, to
 * batch it with others or to simulate it. Needs no signer when `delegator` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareCancelUnbonding(client, {
 *   delegator: 'inj1...',
 *   validator: 'injvaloper1...',
 *   amount: '1.5',
 *   creationHeight: 100_000n,
 * })
 * ```
 *
 * @throws {@link PrepareCancelUnbondingError}
 */
export const prepareCancelUnbonding = async (
  context: PrepareContext,
  request: PrepareCancelUnbondingRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { delegator, validator, creationHeight, ...stake } = validateInput(
    createRequestSchema(),
    request,
  )
  const amount = toStakeCoin(stake)
  const delegatorAddress =
    delegator ??
    (await resolveSignerAddress(context, 'delegator', options?.signal))

  // In the order of the proto fields, which is the one that gets signed.
  const toJson = () => ({
    delegator_address: delegatorAddress,
    validator_address: validator,
    amount: { ...amount },
    creation_height: creationHeight.toString(),
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgCancelUnbondingDelegation.toBinary({
      delegatorAddress,
      validatorAddress: validator,
      amount,
      creationHeight,
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({
      type: 'cosmos-sdk/MsgCancelUnbondingDelegation',
      value: toJson(),
    }),
    eip712V1FieldTypes: { creation_height: 'int64' },
  }
}
