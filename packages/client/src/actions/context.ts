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

export const rejectRole = (
  request: object,
  key: string,
  role: string,
): void => {
  const { [key]: account } = (request ?? {}) as Record<string, unknown>

  if (account !== undefined) {
    throw invalid(
      key,
      `The attached signer is always the ${role}. Attach another one instead`,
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
