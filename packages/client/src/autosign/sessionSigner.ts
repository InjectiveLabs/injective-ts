import { CLIENT_INTERNAL } from '../types/index.js'
import { injectiveToEth } from '../encoding/address.js'
import { AutosignNotReadyError } from '../errors/index.js'
import { signMessage, signTypedData } from '../actions/signer/index.js'
import type { AutosignState } from './state.js'
import type { SessionSigner } from './types.js'
import type { AutosignReader } from './reader.js'
import type {
  Hex,
  GetSessionSigner,
  SigningClientContext,
  GetSessionDirectSigner,
  SigningExtensionContext,
} from '../types/index.js'

const SESSION = { signWith: 'session' } as const

export const createGetSessionSigner =
  (
    context: SigningExtensionContext<AutosignState>,
    { requireSession }: AutosignReader,
  ): GetSessionSigner =>
  async (options) => {
    const session = await requireSession(await context.getAddress(options))

    return session.createOffchainSigner()
  }

export const createGetSessionDirectSigner =
  (
    context: SigningExtensionContext<AutosignState>,
    { requireSession }: AutosignReader,
  ): GetSessionDirectSigner =>
  async (options) =>
    (await requireSession(await context.getAddress(options))).signer

export const connectSessionSigner = async (
  context: SigningExtensionContext<AutosignState>,
  { requireSession }: AutosignReader,
): Promise<SessionSigner> => {
  const primaryAddress = await context.getAddress()
  const { address, signer } = await requireSession(primaryAddress)
  const { pubKey } = await signer.getAccount()

  const getSameSigner: GetSessionSigner = async () => {
    const session = await requireSession(primaryAddress)

    if (session.address !== address) {
      throw new AutosignNotReadyError(
        `The session key of ${address} is no longer on this device`,
      )
    }

    return session.createOffchainSigner()
  }
  const connected: SigningClientContext = {
    [CLIENT_INTERNAL]: {
      ...context[CLIENT_INTERNAL],
      getSessionSigner: getSameSigner,
    },
  }

  return {
    pubKey,
    address,
    evmAddress: injectiveToEth(address),
    signMessage: async (message) =>
      (await signMessage(connected, { message }, SESSION)).signature as Hex,
    signTypedData: async (typedData) =>
      (await signTypedData(connected, typedData, SESSION)).signature,
  }
}
