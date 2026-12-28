import { invalid } from '../errors/index.js'
import { askSigner } from '../tx/signing.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { ethToInjective, normalizeAddress } from '../encoding/address.js'
import type {
  ClientContext,
  ClientInternals,
  InjectiveAddress,
  TransportInternals,
  SigningClientContext,
} from '../types/index.js'

/** All a `prepare*` action needs. The signer is only asked for its address. */
export type PrepareContext = {
  readonly [CLIENT_INTERNAL]: TransportInternals &
    Pick<ClientInternals, 'signer'>
}

export const isSigningContext = (
  context: ClientContext,
): context is SigningClientContext =>
  context[CLIENT_INTERNAL].signer !== undefined

export const rejectSender = (request: object): void => {
  const { from } = (request ?? {}) as { readonly from?: unknown }

  if (from !== undefined) {
    throw invalid(
      'from',
      'The attached signer is always the sender. Attach another one instead',
    )
  }
}

export const resolveSignerAddress = async (
  { [CLIENT_INTERNAL]: { signer } }: PrepareContext,
  path: string,
  signal?: AbortSignal,
): Promise<InjectiveAddress> => {
  if (!signer) {
    throw invalid(path, `Pass \`${path}\`, or attach a signer to the client`)
  }

  return askSigner(
    async () =>
      signer.type === 'eip712'
        ? ethToInjective(await signer.getAddress())
        : normalizeAddress((await signer.getAccount()).address),
    signal,
  )
}
