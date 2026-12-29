import * as v from 'valibot'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  isValidAmount,
  resolveAmount,
  INVALID_AMOUNT,
  createCoinEntries,
} from './coins.js'
import {
  SignerError,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { CoinRequest } from './coins.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const TYPE_URL = '/cosmos.bank.v1beta1.MsgSend'

export type SendRequest = CoinRequest & {
  /** An `inj1` or `0x` address. */
  readonly to: string
}

export type PrepareSendRequest = SendRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly from?: string
}

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createCoinEntries(),
      from: v.optional(createAddressSchema()),
      to: createAddressSchema(),
    }),
    v.forward(
      v.check((coin) => isValidAmount(coin), INVALID_AMOUNT),
      ['amount'],
    ),
  )

export type PrepareSendError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareSendError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message of a transfer without sending it, to batch it with others
 * or to simulate it. Needs no signer when `from` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareSend(client, {
 *   from: 'inj1...',
 *   to: 'inj1...',
 *   amount: '1.5',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link PrepareSendError}
 */
export const prepareSend = async (
  context: PrepareContext,
  request: PrepareSendRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { to, from, ...coin } = validateInput(createRequestSchema(), request)
  const sender =
    from ?? (await resolveSignerAddress(context, 'from', options?.signal))
  const units = await resolveAmount(context, coin, 'amount', options)
  const { denom } = coin
  const amount = units.toString()

  // In the order of the proto fields, which is the one that gets signed.
  const toJson = () => ({
    from_address: sender,
    to_address: to,
    amount: [{ denom, amount }],
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgSend.toBinary({
      fromAddress: sender,
      toAddress: to,
      amount: [{ denom, amount }],
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgSend', value: toJson() }),
  }
}
