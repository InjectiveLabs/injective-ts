import * as v from 'valibot'
import { MsgGrantAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { MSG_GRANT_ALLOWANCE } from './typeUrls.js'
import { resolveGranter } from '../grantParties.js'
import { encodeMsg, toProtoAny } from '../encodeMsg.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { encodeAllowance, createAllowanceSchema } from './encodeAllowance.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { FeeAllowanceInput } from './types.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

export type GrantAllowanceRequest = {
  /** Whose fees to pay: an `inj1` or `0x` address. */
  readonly grantee: string
  readonly allowance: FeeAllowanceInput
}

export type PrepareGrantAllowanceRequest = GrantAllowanceRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly granter?: string
}

const createRequestSchema = () =>
  v.object({
    grantee: createAddressSchema(),
    allowance: createAllowanceSchema(),
    granter: v.optional(createAddressSchema()),
  })

export type PrepareGrantAllowanceError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareGrantAllowanceError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message of a fee allowance without sending it, to batch it with
 * others or to simulate it. Needs no signer when `granter` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareGrant(client, {
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 *   allowance: {
 *     type: 'periodic',
 *     periodSeconds: 86_400n,
 *     periodSpendLimit: [{ denom: 'inj', amount: 10n ** 16n }],
 *   },
 * })
 * ```
 *
 * @throws {@link PrepareGrantAllowanceError}
 */
export const prepareGrant = async (
  context: PrepareContext,
  request: PrepareGrantAllowanceRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { allowance, ...parties } = validateInput(
    createRequestSchema(),
    request,
  )
  const { grantee } = parties
  const granter = await resolveGranter(context, parties, options?.signal)
  const encoded = encodeAllowance(allowance)

  return encodeMsg({
    typeUrl: MSG_GRANT_ALLOWANCE,
    aminoType: 'cosmos-sdk/MsgGrantAllowance',
    value: MsgGrantAllowance.toBinary({
      granter,
      grantee,
      allowance: toProtoAny(encoded),
    }),
    parts: [encoded],
    toFields: ({ nest }) => ({ granter, grantee, allowance: nest(encoded) }),
  })
}
