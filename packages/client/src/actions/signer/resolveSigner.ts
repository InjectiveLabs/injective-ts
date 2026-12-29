import { throwIfAborted } from '../../tx/async.js'
import { missingSession } from '../../tx/session.js'
import { SignWith, CLIENT_INTERNAL } from '../../types/index.js'
import type { SignOptions } from './options.js'
import type { Signer, SigningClientContext } from '../../types/index.js'

export const resolveSigner = async (
  { [CLIENT_INTERNAL]: { signer, getSessionSigner } }: SigningClientContext,
  { signal, signWith }: SignOptions,
): Promise<Signer> => {
  throwIfAborted(signal)

  if (signWith !== SignWith.session) {
    return signer
  }

  if (!getSessionSigner) {
    throw missingSession()
  }

  return getSessionSigner({ signal })
}
