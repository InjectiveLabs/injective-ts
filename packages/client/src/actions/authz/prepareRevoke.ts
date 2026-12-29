import * as v from 'valibot'
import { MsgRevoke } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MSG_REVOKE } from './typeUrls.js'
import { encodeMsg } from '../encodeMsg.js'
import { resolveGranter } from '../grantParties.js'
import { createMsgTypeUrlSchema } from '../grantSchemas.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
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

export type RevokeAuthorizationRequest = {
  /** Who can use it now: an `inj1` or `0x` address. */
  readonly grantee: string
  /** With the leading slash, e.g. `/cosmos.bank.v1beta1.MsgSend`. */
  readonly msgTypeUrl: string
}

export type PrepareRevokeAuthorizationRequest = RevokeAuthorizationRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly granter?: string
}

const createRequestSchema = () =>
  v.object({
    grantee: createAddressSchema(),
    msgTypeUrl: createMsgTypeUrlSchema(),
    granter: v.optional(createAddressSchema()),
  })

export type PrepareRevokeAuthorizationError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareRevokeAuthorizationError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that takes back an authorization without sending it, to
 * batch it with others or to simulate it. Needs no signer when `granter` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareRevoke(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 *   msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
 * })
 * ```
 *
 * @throws {@link PrepareRevokeAuthorizationError}
 */
export const prepareRevoke = async (
  context: PrepareContext,
  request: PrepareRevokeAuthorizationRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { msgTypeUrl, ...parties } = validateInput(
    createRequestSchema(),
    request,
  )
  const { grantee } = parties
  const granter = await resolveGranter(context, parties, options?.signal)

  return encodeMsg({
    typeUrl: MSG_REVOKE,
    aminoType: 'cosmos-sdk/MsgRevoke',
    value: MsgRevoke.toBinary({ granter, grantee, msgTypeUrl }),
    toFields: () => ({ granter, grantee, msg_type_url: msgTypeUrl }),
  })
}
