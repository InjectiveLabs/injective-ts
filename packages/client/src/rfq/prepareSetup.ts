import { prepareGrant } from '../actions/authz/index.js'
import { planSetup, resolveSetupRequest } from './setup.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { SigAuthAction, prepareDelegation } from './sigAuth.js'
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
import type { SetupRequest } from './setup.js'
import type { RfqRequestOptions } from './service.js'
import type { EncodedMsg, PrepareContext } from '../types/index.js'

export type PrepareSetupRequest = SetupRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly trader?: string
  /** For how long to grant it. Defaults to 90 days. */
  readonly grantDurationSeconds?: bigint
}

export type PrepareSetupError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const PrepareSetupError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

/**
 * Builds the messages that grant what the features need and what is missing or
 * ends soon. It is empty when there is nothing to do. The primary wallet has to
 * sign them.
 *
 * @example
 * ```ts
 * const msgs = await prepareSetup(client, { features: ['trade'] })
 *
 * if (msgs.length > 0) {
 *   await send(client, msgs, { signWith: 'wallet' })
 * }
 * ```
 *
 * @throws {@link PrepareSetupError}
 */
export const prepareSetup = async (
  context: PrepareContext,
  request: PrepareSetupRequest,
  options?: RfqRequestOptions,
): Promise<EncodedMsg[]> => {
  const { expiration, ...setup } = resolveSetupRequest(request)
  const trader =
    setup.trader ??
    (await resolveSignerAddress(context, 'trader', options?.signal))
  const { missing } = await planSetup(context, { ...setup, trader }, options)

  return Promise.all(
    missing.map((item) =>
      item.type === 'grant'
        ? prepareGrant(
            context,
            {
              expiration,
              granter: trader,
              grantee: item.grantee,
              authorization: { type: 'generic', msgTypeUrl: item.msgTypeUrl },
            },
            options,
          )
        : prepareDelegation(
            context,
            {
              principal: trader,
              expiresAt: expiration,
              delegate: item.delegate,
              action: SigAuthAction[item.feature],
            },
            options,
          ),
    ),
  )
}
