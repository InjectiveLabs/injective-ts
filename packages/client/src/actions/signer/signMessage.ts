import * as v from 'valibot'
import { SignError } from './errors.js'
import { signDigest } from './signDigest.js'
import { askSigner } from '../../tx/signing.js'
import { assertSignOptions } from './options.js'
import { resolveSigner } from './resolveSigner.js'
import { hashMessage } from '../../encoding/eip191.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { isAdr36Signature } from '../../encoding/adr36.js'
import { assertAccount } from '../../signers/assertAccount.js'
import { SignerError, validateInput } from '../../errors/index.js'
import {
  normalizeAddress,
  pubKeyToInjectiveAddress,
} from '../../encoding/address.js'
import type { SignOptions } from './options.js'
import type {
  Hex,
  InjectiveAddress,
  CosmosAminoSigner,
  CosmosDirectSigner,
  SigningClientContext,
} from '../../types/index.js'

export type SignMessageRequest = {
  /** A text, or bytes that are signed as they are. */
  readonly message: string | Uint8Array
}

export type Eip191Signature = {
  readonly type: 'eip191'
  readonly address: InjectiveAddress
  /** 65 bytes, with 27 or 28 as `v`. */
  readonly signature: Hex
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubKey: Uint8Array
}

/**
 * A signature over the ADR-36 document of the message. Which digest of it was
 * signed depends on the wallet: verify it with keccak256, and with SHA-256 if
 * that fails.
 */
export type Adr36Signature = {
  readonly type: 'adr36'
  readonly address: InjectiveAddress
  /** In base64. */
  readonly signature: string
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubKey: Uint8Array
}

/** `type` says how to verify it. */
export type SignedMessage = Eip191Signature | Adr36Signature

const createRequestSchema = () =>
  v.object({
    message: v.union(
      [v.string(), v.instance(Uint8Array)],
      'Expected a text or bytes',
    ),
  })

export type SignMessageError = SignError

export const SignMessageError = SignError

const signAdr36 = async (
  signer: CosmosDirectSigner | CosmosAminoSigner,
  chainId: string,
  message: string | Uint8Array,
  signal?: AbortSignal,
): Promise<Adr36Signature> => {
  const { signArbitrary } = signer

  if (!signArbitrary) {
    throw new SignerError(
      'The wallet can not sign messages: its signer has no `signArbitrary`',
    )
  }

  const { address, pubKey } = await askSigner(() => signer.getAccount(), signal)
  const signature = await askSigner(
    () => signArbitrary.call(signer, chainId, address, message),
    signal,
  )

  assertAccount(address, pubKeyToInjectiveAddress(pubKey))

  if (!isAdr36Signature(signature, pubKey, { address, message })) {
    const current = await askSigner(() => signer.getAccount(), signal)

    assertAccount(address, current.address)

    throw new SignerError(
      'The wallet did not sign the message as ADR-36, or not with its account',
    )
  }

  return {
    pubKey,
    signature,
    type: 'adr36',
    address: normalizeAddress(address),
  }
}

/**
 * Signs a message that is not a transaction, such as a login. EVM wallets, digest
 * signers and the session sign it with EIP-191 (`personal_sign`), and Cosmos
 * wallets with ADR-36. Nothing is sent.
 *
 * The signature is verified. One of another account than the signer's is an
 * `AccountMismatchError`, also when a smart account made it, and a `SignerError`
 * when a Cosmos wallet signed something else than the ADR-36 document.
 *
 * @example
 * ```ts
 * const { address, signature } = await signMessage(client, {
 *   message: `Sign in: ${nonce}`,
 * })
 * ```
 *
 * @throws {@link SignMessageError}
 */
export const signMessage = async (
  context: SigningClientContext,
  request: SignMessageRequest,
  options: SignOptions = {},
): Promise<SignedMessage> => {
  const { message } = validateInput(createRequestSchema(), request)

  assertSignOptions(options)

  const { signal } = options
  const signer = await resolveSigner(context, options)

  if (signer.type === 'cosmos-direct' || signer.type === 'cosmos-amino') {
    const { chainId } = context[CLIENT_INTERNAL].network

    return signAdr36(signer, chainId, message, signal)
  }

  const signed = await signDigest(signer, {
    signal,
    digest: hashMessage(message),
    signWithWallet: async (wallet) => {
      if (!wallet.signMessage) {
        throw new SignerError('The wallet can not sign messages')
      }

      return wallet.signMessage(message)
    },
  })

  return { ...signed, type: 'eip191' }
}
