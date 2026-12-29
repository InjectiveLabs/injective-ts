import * as v from 'valibot'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  SigAuthAction,
  fetchDelegationEnd,
  prepareDelegationRevoke,
} from './sigAuth.js'
import {
  SignerError,
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { RfqRequestOptions } from './service.js'
import type { EncodedMsg, PrepareContext } from '../types/index.js'

export type PrepareRevokeRequest = {
  /** The session that may no longer sign: an `inj1` or `0x` address. */
  readonly sessionAddress: string
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly trader?: string
}

const createRequestSchema = () =>
  v.object({
    sessionAddress: createAddressSchema(),
    trader: v.optional(createAddressSchema()),
  })

export type PrepareRevokeError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const PrepareRevokeError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

/**
 * Builds the messages that end everything that a session may sign for an account
 * for RFQ. It is empty when there is nothing to end. The primary wallet has to
 * sign them. Needs only the address of the session, not its key.
 *
 * **Take-profits and stop-losses that the session signed no longer execute**
 * after that, so set them again with the wallet to keep a position protected.
 *
 * What the session may send is not part of it: that is what `autosign.revoke`
 * takes back. The grants of the account to the RFQ contract stay, because they
 * are not about the session. Take those back with `authz.revoke`.
 *
 * @example
 * ```ts
 * const msgs = await prepareRevoke(client, { sessionAddress: 'inj1...' })
 *
 * if (msgs.length > 0) {
 *   await send(client, msgs, { signWith: 'wallet' })
 * }
 * ```
 *
 * @throws {@link PrepareRevokeError}
 */
export const prepareRevoke = async (
  context: PrepareContext,
  request: PrepareRevokeRequest,
  options?: RfqRequestOptions,
): Promise<EncodedMsg[]> => {
  const { trader, sessionAddress } = validateInput(
    createRequestSchema(),
    request,
  )
  const principal =
    trader ?? (await resolveSignerAddress(context, 'trader', options?.signal))
  const msgs = await Promise.all(
    Object.values(SigAuthAction).map(async (action) => {
      const delegation = { action, principal, delegate: sessionAddress }
      const end = await fetchDelegationEnd(context, delegation, options)

      return end === undefined
        ? []
        : [await prepareDelegationRevoke(context, delegation, options)]
    }),
  )

  return msgs.flat()
}
