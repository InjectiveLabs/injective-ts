import * as v from 'valibot'
import { MsgUndelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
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

const TYPE_URL = '/cosmos.staking.v1beta1.MsgUndelegate'

export type UndelegateRequest = StakeRequest & {
  /** An `injvaloper1` address. */
  readonly validator: string
}

export type PrepareUndelegateRequest = UndelegateRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly delegator?: string
}

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createStakeEntries(),
      delegator: v.optional(createAddressSchema()),
      validator: createValidatorAddressSchema(),
    }),
    v.forward(
      v.check((stake) => isValidAmount(stake), INVALID_AMOUNT),
      ['amount'],
    ),
  )

export type PrepareUndelegateError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareUndelegateError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that unstakes INJ from a validator without sending it, to
 * batch it with others or to simulate it. Needs no signer when `delegator` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareUndelegate(client, {
 *   delegator: 'inj1...',
 *   validator: 'injvaloper1...',
 *   amount: '1.5',
 * })
 * ```
 *
 * @throws {@link PrepareUndelegateError}
 */
export const prepareUndelegate = async (
  context: PrepareContext,
  request: PrepareUndelegateRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { delegator, validator, ...stake } = validateInput(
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
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgUndelegate.toBinary({
      delegatorAddress,
      validatorAddress: validator,
      amount,
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgUndelegate', value: toJson() }),
  }
}
