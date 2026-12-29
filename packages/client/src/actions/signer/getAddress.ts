import { resolveSignerAddress } from '../../tx/signerAddress.js'
import {
  SignerError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type {
  RequestOptions,
  InjectiveAddress,
  SigningClientContext,
} from '../../types/index.js'

export type GetAddressError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const GetAddressError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Asks the signer for its `inj1` address. It is that of the primary wallet, also
 * while `autosign` is active.
 *
 * @example
 * ```ts
 * const address = await getAddress(client)
 * ```
 *
 * @throws {@link GetAddressError}
 */
export const getAddress = async (
  context: SigningClientContext,
  options?: Pick<RequestOptions, 'signal'>,
): Promise<InjectiveAddress> =>
  resolveSignerAddress(context, 'signer', options?.signal)
