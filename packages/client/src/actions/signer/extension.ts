import { getAddress } from './getAddress.js'
import { signMessage } from './signMessage.js'
import { signTypedData } from './signTypedData.js'
import { defineExtension } from '../../extension/index.js'
import type { SignOptions } from './options.js'
import type { SignedTypedData } from './signTypedData.js'
import type { SignedMessage, SignMessageRequest } from './signMessage.js'
import type {
  Extension,
  TypedData,
  RequestOptions,
  InjectiveAddress,
  SigningClientContext,
} from '../../types/index.js'

export type SignerWriteActions = {
  /**
   * Asks the signer for its `inj1` address. It is that of the primary wallet,
   * also while `autosign` is active.
   *
   * @example
   * ```ts
   * const address = await client.signer.getAddress()
   * ```
   *
   * @throws `GetAddressError`
   */
  getAddress(
    options?: Pick<RequestOptions, 'signal'>,
  ): Promise<InjectiveAddress>
  /**
   * Signs a message that is not a transaction, such as a login. EVM wallets,
   * digest signers and the session sign it with EIP-191 (`personal_sign`), and
   * Cosmos wallets with ADR-36. Nothing is sent.
   *
   * An EIP-191 signature of another account than the signer's is an
   * `AccountMismatchError`, also when a smart account made it.
   *
   * @example
   * ```ts
   * const { address, signature } = await client.signer.signMessage({
   *   message: `Sign in: ${nonce}`,
   * })
   * ```
   *
   * @throws `SignMessageError`
   */
  signMessage(
    request: SignMessageRequest,
    options?: SignOptions,
  ): Promise<SignedMessage>
  /**
   * Signs EIP-712 typed data that is not a transaction, of any domain and chain.
   * Without `types.EIP712Domain`, it is derived from the standard fields of
   * `domain`. Pass it when the domain has other fields, types or another order.
   * Nothing is sent. Cosmos signers can't sign it, which is a `ValidationError`,
   * but their session can.
   *
   * A signature of another account than the signer's is an
   * `AccountMismatchError`, also when a smart account made it.
   *
   * @example
   * ```ts
   * const { address, signature } = await client.signer.signTypedData(
   *   typedData,
   *   { signWith: 'session' },
   * )
   * ```
   *
   * @throws `SignTypedDataError`
   */
  signTypedData(
    typedData: TypedData,
    options?: SignOptions,
  ): Promise<SignedTypedData>
}

type NoReadActions = Record<never, never>

/** Empty, because every method needs a signer. */
export type SignerScope = {
  readonly signer: NoReadActions
}

export type SignerSigningScope = {
  readonly signer: SignerWriteActions
}

const bindWriteActions = (
  context: SigningClientContext,
): SignerWriteActions => ({
  getAddress: (options) => getAddress(context, options),
  signMessage: (request, options) => signMessage(context, request, options),
  signTypedData: (typedData, options) =>
    signTypedData(context, typedData, options),
})

/**
 * Adds `client.signer`: the address of the signer, and signatures of what is not
 * a transaction. All of it needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ signer: wallet }).extend(signer())
 * const { signature } = await client.signer.signMessage({ message: 'Sign in' })
 * ```
 */
export const signer = (): Extension<
  'signer',
  NoReadActions,
  SignerWriteActions
> => defineExtension({ name: 'signer', write: bindWriteActions })
