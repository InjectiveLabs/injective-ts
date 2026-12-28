import { base64 } from '@scure/base'

/** The signature itself, in base64 or bytes, or CosmJS's `StdSignature`. */
export type CosmosSignatureLike =
  | string
  | Uint8Array
  | { readonly signature: string | Uint8Array }

export const normalizeSignature = (
  signature: CosmosSignatureLike,
): Uint8Array => {
  if (typeof signature === 'string') {
    return base64.decode(signature)
  }

  return 'signature' in signature
    ? normalizeSignature(signature.signature)
    : signature
}
