import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { MsgInstantiateContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import { resolveFunds } from './funds.js'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  createFundsSchema,
  createCodeIdSchema,
  createJsonTextSchema,
} from './schemas.js'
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
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const TYPE_URL = '/cosmwasm.wasm.v1.MsgInstantiateContract'
const MAX_LABEL_BYTES = 128

/** What Go's `unicode.IsPrint` accepts, which the chain checks labels with. */
const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]*$/u

export type InstantiateRequest = {
  readonly codeId: bigint
  /**
   * What to instantiate it with, e.g. `{ count: 0 }`. A `bigint` in it becomes
   * a string.
   */
  readonly msg: object
  /** A name for the contract, of up to 128 bytes of printable characters. */
  readonly label: string
  /**
   * The `inj1` or `0x` address that can migrate the contract. Nobody can when
   * omitted.
   */
  readonly admin?: string
  readonly funds?: readonly CoinRequest[]
}

export type PrepareInstantiateRequest = InstantiateRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.object({
    sender: v.optional(createAddressSchema()),
    codeId: createCodeIdSchema(),
    msg: createJsonTextSchema(),
    label: v.pipe(
      v.string(),
      v.nonEmpty('Expected a label'),
      v.maxBytes(MAX_LABEL_BYTES),
      v.regex(PRINTABLE, 'Expected only printable characters'),
      v.check(
        (label) => label === label.trim(),
        'Expected a label without surrounding whitespace',
      ),
    ),
    admin: v.optional(createAddressSchema()),
    funds: createFundsSchema(),
  })

export type PrepareInstantiateError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareInstantiateError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that instantiates a contract without sending it, to batch
 * it with others or to simulate it. Needs no signer when `sender` is given.
 *
 * It can't be signed with EIP-712 V1, only with V2.
 *
 * @example
 * ```ts
 * const msg = await prepareInstantiate(client, {
 *   sender: 'inj1...',
 *   codeId: 1n,
 *   label: 'counter',
 *   msg: { count: 0 },
 * })
 * ```
 *
 * @throws {@link PrepareInstantiateError}
 */
export const prepareInstantiate = async (
  context: PrepareContext,
  request: PrepareInstantiateRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { msg, label, admin, codeId, ...input } = validateInput(
    createRequestSchema(),
    request,
  )
  const sender =
    input.sender ??
    (await resolveSignerAddress(context, 'sender', options?.signal))
  const funds = await resolveFunds(context, input.funds, options)
  const toJson = () => ({
    code_id: codeId.toString(),
    label,
    msg: JSON.parse(msg),
    funds,
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgInstantiateContract.toBinary({
      sender,
      admin: admin ?? '',
      codeId,
      label,
      msg: utf8ToBytes(msg),
      funds: [...funds],
    }),
    // The chain keeps an empty admin in proto JSON, but leaves it out of Amino.
    toProtoJson: () => ({
      '@type': TYPE_URL,
      sender,
      admin: admin ?? '',
      ...toJson(),
    }),
    toAmino: () => ({
      type: 'wasm/MsgInstantiateContract',
      value: { sender, ...(admin && { admin }), ...toJson() },
    }),
    eip712V1UnsupportedReason: 'its `msg` is a JSON object',
  }
}
