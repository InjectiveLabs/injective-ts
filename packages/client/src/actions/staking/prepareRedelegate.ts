import * as v from 'valibot'
import { MsgBeginRedelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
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

const TYPE_URL = '/cosmos.staking.v1beta1.MsgBeginRedelegate'

export type RedelegateRequest = StakeRequest & {
  /** The `injvaloper1` address to move the stake from. */
  readonly srcValidator: string
  /** The `injvaloper1` address to move the stake to. */
  readonly dstValidator: string
}

export type PrepareRedelegateRequest = RedelegateRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly delegator?: string
}

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createStakeEntries(),
      delegator: v.optional(createAddressSchema()),
      srcValidator: createValidatorAddressSchema(),
      dstValidator: createValidatorAddressSchema(),
    }),
    v.forward(
      v.check((stake) => isValidAmount(stake), INVALID_AMOUNT),
      ['amount'],
    ),
  )

export type PrepareRedelegateError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareRedelegateError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that moves stake to another validator without sending it,
 * to batch it with others or to simulate it. Needs no signer when `delegator`
 * is given.
 *
 * @example
 * ```ts
 * const msg = await prepareRedelegate(client, {
 *   delegator: 'inj1...',
 *   srcValidator: 'injvaloper1...',
 *   dstValidator: 'injvaloper1...',
 *   amount: '1.5',
 * })
 * ```
 *
 * @throws {@link PrepareRedelegateError}
 */
export const prepareRedelegate = async (
  context: PrepareContext,
  request: PrepareRedelegateRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { delegator, srcValidator, dstValidator, ...stake } = validateInput(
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
    validator_src_address: srcValidator,
    validator_dst_address: dstValidator,
    amount: { ...amount },
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgBeginRedelegate.toBinary({
      delegatorAddress,
      validatorSrcAddress: srcValidator,
      validatorDstAddress: dstValidator,
      amount,
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgBeginRedelegate', value: toJson() }),
  }
}
