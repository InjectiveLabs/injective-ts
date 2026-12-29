import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { MsgMigrateContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { createCodeIdSchema, createJsonTextSchema } from './schemas.js'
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

const TYPE_URL = '/cosmwasm.wasm.v1.MsgMigrateContract'

export type MigrateRequest = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
  readonly codeId: bigint
  /** What to migrate it with, e.g. `{}`. A `bigint` in it becomes a string. */
  readonly msg: object
}

export type PrepareMigrateRequest = MigrateRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.object({
    sender: v.optional(createAddressSchema()),
    contract: createAddressSchema(),
    codeId: createCodeIdSchema(),
    msg: createJsonTextSchema(),
  })

export type PrepareMigrateError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareMigrateError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that migrates a contract to another code without sending
 * it, to batch it with others or to simulate it. Needs no signer when `sender`
 * is given.
 *
 * It can't be signed with EIP-712 V1, only with V2.
 *
 * @example
 * ```ts
 * const msg = await prepareMigrate(client, {
 *   sender: 'inj1...',
 *   contract: 'inj1...',
 *   codeId: 2n,
 *   msg: {},
 * })
 * ```
 *
 * @throws {@link PrepareMigrateError}
 */
export const prepareMigrate = async (
  context: PrepareContext,
  request: PrepareMigrateRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { msg, codeId, contract, ...input } = validateInput(
    createRequestSchema(),
    request,
  )
  const sender =
    input.sender ??
    (await resolveSignerAddress(context, 'sender', options?.signal))

  // In the order of the proto fields, which is the one that gets signed.
  const toJson = () => ({
    sender,
    contract,
    code_id: codeId.toString(),
    msg: JSON.parse(msg),
  })

  return {
    typeUrl: TYPE_URL,
    value: MsgMigrateContract.toBinary({
      sender,
      contract,
      codeId,
      msg: utf8ToBytes(msg),
    }),
    toProtoJson: () => ({ '@type': TYPE_URL, ...toJson() }),
    toAmino: () => ({ type: 'wasm/MsgMigrateContract', value: toJson() }),
    eip712V1UnsupportedReason: 'its `msg` is a JSON object',
  }
}
