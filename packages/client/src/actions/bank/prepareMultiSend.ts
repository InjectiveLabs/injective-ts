import * as v from 'valibot'
import { MsgMultiSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { mergeCoins, resolveCoins, createCoinSchema } from './coins.js'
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

const TYPE_URL = '/cosmos.bank.v1beta1.MsgMultiSend'

export type MultiSendOutput = {
  /** An `inj1` or `0x` address. */
  readonly to: string
  readonly coins: readonly CoinRequest[]
}

export type MultiSendRequest = {
  /** Who receives what. The sender pays the total of each denom. */
  readonly outputs: readonly MultiSendOutput[]
}

export type PrepareMultiSendRequest = MultiSendRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly from?: string
}

const createRequestSchema = () =>
  v.object({
    from: v.optional(createAddressSchema()),
    outputs: v.pipe(
      v.array(
        v.object({
          to: createAddressSchema(),
          coins: v.pipe(
            v.array(createCoinSchema()),
            v.nonEmpty('Expected at least one coin'),
          ),
        }),
      ),
      v.nonEmpty('Expected at least one output'),
    ),
  })

export type PrepareMultiSendError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareMultiSendError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message of a transfer to several accounts without sending it, to
 * batch it with others or to simulate it. Needs no signer when `from` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareMultiSend(client, {
 *   from: 'inj1...',
 *   outputs: [
 *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '1' }] },
 *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '2.5' }] },
 *   ],
 * })
 * ```
 *
 * @throws {@link PrepareMultiSendError}
 */
export const prepareMultiSend = async (
  context: PrepareContext,
  request: PrepareMultiSendRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { from, outputs } = validateInput(createRequestSchema(), request)
  const sender =
    from ?? (await resolveSignerAddress(context, 'from', options?.signal))
  const recipients = await Promise.all(
    outputs.map(async ({ to, coins }, index) => ({
      address: to,
      coins: await resolveCoins(
        context,
        coins,
        `outputs.${index}.coins`,
        options,
      ),
    })),
  )
  // The chain only accepts one input, which has to equal the outputs.
  const total = mergeCoins(recipients.flatMap(({ coins }) => coins))

  // The proto fields have the same names and order as the JSON ones.
  const toMessage = () => ({
    inputs: [{ address: sender, coins: total }],
    outputs: recipients,
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgMultiSend.toBinary(toMessage()),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toMessage() }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgMultiSend', value: toMessage() }),
  }
}
