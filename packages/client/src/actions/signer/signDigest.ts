import { requestSignature } from '../../tx/signing.js'
import { fetchSignerAddress } from '../../tx/signerAddress.js'
import { pubKeyToInjectiveAddress } from '../../encoding/address.js'
import { recoverPubKey, encodeSignature } from '../../encoding/signature.js'
import type { RecoveredSignature } from '../../tx/signing.js'
import type {
  Hex,
  DigestSigner,
  Eip712Signer,
  InjectiveAddress,
} from '../../types/index.js'

type SignDigestRequest = {
  readonly digest: Uint8Array
  readonly signWithWallet: (signer: Eip712Signer) => Promise<Hex>
  readonly signal?: AbortSignal
}

const signRecoverable = async (
  signer: DigestSigner,
  digest: Uint8Array,
  address: InjectiveAddress,
): Promise<Hex> => {
  const rs = await signer.signDigest(digest)
  const signature = encodeSignature(rs, 0)

  return pubKeyToInjectiveAddress(recoverPubKey(digest, signature)) === address
    ? signature
    : encodeSignature(rs, 1)
}

export const signDigest = async (
  signer: Eip712Signer | DigestSigner,
  { digest, signal, signWithWallet }: SignDigestRequest,
): Promise<RecoveredSignature & { readonly address: InjectiveAddress }> => {
  const address = await fetchSignerAddress(signer, signal)
  const signed = await requestSignature({
    digest,
    signal,
    address,
    sign: () =>
      signer.type === 'digest'
        ? signRecoverable(signer, digest, address)
        : signWithWallet(signer),
  })

  return { ...signed, address }
}
