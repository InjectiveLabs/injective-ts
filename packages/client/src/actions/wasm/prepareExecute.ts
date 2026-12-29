import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { MsgExecuteContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { resolveFunds } from './funds.js'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { createFundsSchema, createJsonTextSchema } from './schemas.js'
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
import type { CoinRequest } from '../bank/coins.js'
import type {
  Coin,
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const TYPE_URL = '/cosmwasm.wasm.v1.MsgExecuteContract'
const COMPAT_TYPE_URL = '/injective.wasmx.v1.MsgExecuteContractCompat'

export type ExecuteRequest = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
  /**
   * What to execute, e.g. `{ deposit: {} }`. A `bigint` in it becomes a string.
   */
  readonly msg: object
  readonly funds?: readonly CoinRequest[]
  /**
   * Defaults to `true`: the message that every way of signing supports. With
   * `false` it is a plain `MsgExecuteContract`, which EIP-712 V1 can't sign. An
   * authorization to execute only covers the message it was granted for.
   */
  readonly compat?: boolean
}

export type PrepareExecuteRequest = ExecuteRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.object({
    sender: v.optional(createAddressSchema()),
    contract: createAddressSchema(),
    msg: createJsonTextSchema(),
    funds: createFundsSchema(),
    compat: v.optional(v.boolean(), true),
  })

export type PrepareExecuteError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareExecuteError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

type Execution = {
  readonly sender: string
  readonly contract: string
  readonly msg: string
  readonly funds: readonly Coin[]
}

export const encodeExecuteCompat = ({
  msg,
  funds,
  sender,
  contract,
}: Omit<Execution, 'funds'> & { readonly funds: string }): EncodedMsg => {
  // The proto fields have the same names and order as the JSON ones.
  const toMessage = () => ({ sender, contract, msg, funds })

  return {
    typeUrl: COMPAT_TYPE_URL,
    value: MsgExecuteContractCompat.toBinary(toMessage()),
    toProtoJson: () => ({ '@type': COMPAT_TYPE_URL, ...toMessage() }),
    toAmino: () => ({
      type: 'wasmx/MsgExecuteContractCompat',
      value: toMessage(),
    }),
  }
}

const encodeCompat = ({ funds, ...execution }: Execution): EncodedMsg =>
  encodeExecuteCompat({
    ...execution,
    funds: funds.map(({ denom, amount }) => amount + denom).join(',') || '0',
  })

const encodeExecute = ({
  msg,
  funds,
  sender,
  contract,
}: Execution): EncodedMsg => {
  // In the order of the proto fields, which is the one that gets signed.
  const toJson = () => ({
    sender,
    contract,
    msg: JSON.parse(msg),
    funds,
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgExecuteContract.toBinary({
      sender,
      contract,
      msg: utf8ToBytes(msg),
      funds: [...funds],
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({ type: 'wasm/MsgExecuteContract', value: toJson() }),
    eip712V1UnsupportedReason: 'its `msg` is a JSON object',
  }
}

/**
 * Builds the message that executes a contract without sending it, to batch it
 * with others or to simulate it. Needs no signer when `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareExecute(client, {
 *   sender: 'inj1...',
 *   contract: 'inj1...',
 *   msg: { deposit: {} },
 *   funds: [{ denom: 'inj', amount: '1.5' }],
 * })
 * ```
 *
 * @throws {@link PrepareExecuteError}
 */
export const prepareExecute = async (
  context: PrepareContext,
  request: PrepareExecuteRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { msg, funds, compat, sender, contract } = validateInput(
    createRequestSchema(),
    request,
  )
  const execution: Execution = {
    msg,
    contract,
    sender:
      sender ??
      (await resolveSignerAddress(context, 'sender', options?.signal)),
    funds: await resolveFunds(context, funds, options),
  }

  return compat ? encodeCompat(execution) : encodeExecute(execution)
}
