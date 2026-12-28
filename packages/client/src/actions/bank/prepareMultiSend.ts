import * as v from 'valibot'
import { MsgMultiSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { createAddressSchema } from '../schemas.js'
import { resolveSignerAddress } from '../context.js'
import {
  isValidAmount,
  resolveAmount,
  INVALID_AMOUNT,
  createCoinEntries,
} from './coins.js'
import {
  SignerError,
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
} from '../../errors/index.js'
import type { CoinRequest } from './coins.js'
import type { PrepareContext } from '../context.js'
import type { Coin, EncodedMsg, RequestOptions } from '../../types/index.js'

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

const createCoinSchema = () =>
  v.pipe(
    v.object(createCoinEntries()),
    v.forward(
      v.check((coin) => isValidAmount(coin), INVALID_AMOUNT),
      ['amount'],
    ),
  )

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

export const PrepareMultiSendError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
)

type CoinAmount = readonly [denom: string, amount: bigint]

type Party = {
  readonly address: string
  readonly amounts: readonly CoinAmount[]
}

/** The chain wants the coins sorted, and each denom once. */
const toCoins = (amounts: readonly CoinAmount[]): Coin[] => {
  const totals = new Map<string, bigint>()

  for (const [denom, amount] of amounts) {
    totals.set(denom, (totals.get(denom) ?? 0n) + amount)
  }

  return [...totals.keys()]
    .sort()
    .map((denom) => ({ denom, amount: String(totals.get(denom)) }))
}

const toProtoParty = ({ address, amounts }: Party) => ({
  address,
  coins: toCoins(amounts),
})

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
  const { from, outputs } = parseUserInput(createRequestSchema(), request)
  const sender =
    from ?? (await resolveSignerAddress(context, 'from', options?.signal))
  const recipients: readonly Party[] = await Promise.all(
    outputs.map(async ({ to, coins }, index) => ({
      address: to,
      amounts: await Promise.all(
        coins.map(async (coin, coinIndex) => {
          const path = `outputs.${index}.coins.${coinIndex}.amount`

          return [
            coin.denom,
            await resolveAmount(context, coin, path, options),
          ] as const
        }),
      ),
    })),
  )
  // The chain only accepts one input, which has to equal the outputs.
  const payer: Party = {
    address: sender,
    amounts: recipients.flatMap(({ amounts }) => amounts),
  }

  // The proto fields have the same names and order as the JSON ones.
  const toMessage = () => ({
    inputs: [toProtoParty(payer)],
    outputs: recipients.map(toProtoParty),
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgMultiSend.toBinary(toMessage()),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toMessage() }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgMultiSend', value: toMessage() }),
  }
}
