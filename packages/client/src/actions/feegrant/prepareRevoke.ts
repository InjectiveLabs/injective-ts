import * as v from 'valibot'
import { MsgRevokeAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { encodeMsg } from '../encodeMsg.js'
import { resolveGranter } from '../grantParties.js'
import { MSG_REVOKE_ALLOWANCE } from './typeUrls.js'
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

export type RevokeAllowanceRequest = {
  /** Whose fees are paid now: an `inj1` or `0x` address. */
  readonly grantee: string
}

export type PrepareRevokeAllowanceRequest = RevokeAllowanceRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly granter?: string
}

const createRequestSchema = () =>
  v.object({
    grantee: createAddressSchema(),
    granter: v.optional(createAddressSchema()),
  })

export type PrepareRevokeAllowanceError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareRevokeAllowanceError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that takes back a fee allowance without sending it, to
 * batch it with others or to simulate it. Needs no signer when `granter` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareRevoke(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 * })
 * ```
 *
 * @throws {@link PrepareRevokeAllowanceError}
 */
export const prepareRevoke = async (
  context: PrepareContext,
  request: PrepareRevokeAllowanceRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const parties = validateInput(createRequestSchema(), request)
  const { grantee } = parties
  const granter = await resolveGranter(context, parties, options?.signal)

  return encodeMsg({
    typeUrl: MSG_REVOKE_ALLOWANCE,
    aminoType: 'cosmos-sdk/MsgRevokeAllowance',
    value: MsgRevokeAllowance.toBinary({ granter, grantee }),
    toFields: () => ({ granter, grantee }),
  })
}
