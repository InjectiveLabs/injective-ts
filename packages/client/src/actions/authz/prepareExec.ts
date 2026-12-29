import * as v from 'valibot'
import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MSG_EXEC } from './typeUrls.js'
import { validateMsgBatch } from '../tx/schemas.js'
import { encodeMsg, toProtoAny } from '../encodeMsg.js'
import { resolveSignerAddress } from '../../tx/signerAddress.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { toExecV1Types, toEip712V1Msg } from '../../encoding/eip712.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { TxMsgs } from '../tx/schemas.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

const AMINO_TYPE = 'cosmos-sdk/MsgExec'

export type ExecRequest = {
  /**
   * One message, or several. The sender of each is the account that gave the
   * authorization, so prepare it with that address.
   */
  readonly msgs: TxMsgs
}

export type PrepareExecRequest = ExecRequest & {
  /**
   * Who was authorized: an `inj1` or `0x` address. Defaults to the signer's.
   */
  readonly grantee?: string
}

const createRequestSchema = () =>
  v.object({
    grantee: v.optional(createAddressSchema()),
    msgs: v.custom<TxMsgs>(
      (msgs) => typeof msgs === 'object' && msgs !== null,
      'Expected a message or an array of messages',
    ),
  })

export type PrepareExecError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareExecError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that sends others on behalf of the accounts that
 * authorized it, without sending it, to batch it or to simulate it. Needs no
 * signer when `grantee` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareExec(client, {
 *   grantee: 'inj1...',
 *   msgs: [msg1, msg2],
 * })
 * ```
 *
 * @throws {@link PrepareExecError}
 */
export const prepareExec = async (
  context: PrepareContext,
  request: PrepareExecRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { msgs, ...query } = validateInput(createRequestSchema(), request)
  const parts = validateMsgBatch(msgs)
  const grantee =
    query.grantee ??
    (await resolveSignerAddress(context, 'grantee', options?.signal))

  const msg = encodeMsg({
    parts,
    typeUrl: MSG_EXEC,
    aminoType: AMINO_TYPE,
    value: MsgExec.toBinary({ grantee, msgs: parts.map(toProtoAny) }),
    toFields: ({ nest }) => ({ grantee, msgs: parts.map(nest) }),
  })

  return {
    ...msg,
    toEip712: () => ({
      type: AMINO_TYPE,
      value: { grantee, msgs: parts.map((part) => toEip712V1Msg(part)) },
    }),
    toEip712Types: () => toExecV1Types(parts),
  }
}
