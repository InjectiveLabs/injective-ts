import { askSigner } from './signing.js'
import { invalid } from '../errors/index.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { ethToInjective, normalizeAddress } from '../encoding/address.js'
import type {
  Signer,
  PrepareContext,
  InjectiveAddress,
} from '../types/index.js'

export const fetchSignerAddress = (
  signer: Signer,
  signal?: AbortSignal,
): Promise<InjectiveAddress> =>
  askSigner(async () => {
    if (signer.type === 'eip712') {
      return ethToInjective(await signer.getAddress())
    }

    return normalizeAddress(
      signer.getAddress
        ? await signer.getAddress()
        : (await signer.getAccount()).address,
    )
  }, signal)

export const resolveSignerAddress = async (
  { [CLIENT_INTERNAL]: { signer } }: PrepareContext,
  path: string,
  signal?: AbortSignal,
): Promise<InjectiveAddress> => {
  if (!signer) {
    throw invalid(path, `Pass \`${path}\`, or attach a signer to the client`)
  }

  return fetchSignerAddress(signer, signal)
}
