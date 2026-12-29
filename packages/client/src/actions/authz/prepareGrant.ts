import * as v from 'valibot'
import { MsgGrant } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MSG_GRANT } from './typeUrls.js'
import { resolveGranter } from '../grantParties.js'
import { encodeMsg, toProtoAny } from '../encodeMsg.js'
import { createTimestampSchema } from '../grantSchemas.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import {
  encodeAuthorization,
  createAuthorizationSchema,
} from './encodeAuthorization.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { AuthorizationInput } from './types.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

export type GrantAuthorizationRequest = {
  /** Who can use it: an `inj1` or `0x` address. */
  readonly grantee: string
  readonly authorization: AuthorizationInput
  /** In whole seconds, rounded down. It never expires when omitted. */
  readonly expiration?: Date
}

export type PrepareGrantAuthorizationRequest = GrantAuthorizationRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly granter?: string
}

const createRequestSchema = () =>
  v.object({
    grantee: createAddressSchema(),
    authorization: createAuthorizationSchema(),
    granter: v.optional(createAddressSchema()),
    expiration: v.optional(createTimestampSchema()),
  })

export type PrepareGrantAuthorizationError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareGrantAuthorizationError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message of an authorization without sending it, to batch it with
 * others or to simulate it. Needs no signer when `granter` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareGrant(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 *   authorization: {
 *     type: 'contractExecutionCompat',
 *     grants: [
 *       {
 *         contract: 'inj1...',
 *         limit: { type: 'maxCalls', remaining: 100n },
 *         filter: { type: 'acceptedKeys', keys: ['swap'] },
 *       },
 *     ],
 *   },
 * })
 * ```
 *
 * @throws {@link PrepareGrantAuthorizationError}
 */
export const prepareGrant = async (
  context: PrepareContext,
  request: PrepareGrantAuthorizationRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { expiration, authorization, ...parties } = validateInput(
    createRequestSchema(),
    request,
  )
  const { grantee } = parties
  const granter = await resolveGranter(context, parties, options?.signal)
  const encoded = encodeAuthorization(authorization)

  return encodeMsg({
    typeUrl: MSG_GRANT,
    aminoType: 'cosmos-sdk/MsgGrant',
    value: MsgGrant.toBinary({
      granter,
      grantee,
      grant: { authorization: toProtoAny(encoded), expiration },
    }),
    parts: [encoded],
    toFields: ({ nest, timestampField }) => ({
      granter,
      grantee,
      grant: {
        authorization: nest(encoded),
        ...timestampField('expiration', expiration),
      },
    }),
  })
}
