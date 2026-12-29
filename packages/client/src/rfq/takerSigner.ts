import { invalid, AutosignError } from '../errors/index.js'
import { fetchSignerAddress } from '../tx/signerAddress.js'
import { SignWith, CLIENT_INTERNAL } from '../types/index.js'
import { SigAuthAction, fetchDelegationEnd } from './sigAuth.js'
import type { RfqRequestOptions } from './service.js'
import type { TakerStreamParams } from './takerStream.js'
import type { ClientContext, SigningClientContext } from '../types/index.js'

type StreamSignerOptions = RfqRequestOptions & {
  readonly authenticate?: boolean
}

const canSign = (context: ClientContext): context is SigningClientContext =>
  context[CLIENT_INTERNAL].signer !== undefined

const maySessionSign = async (
  context: SigningClientContext,
  taker: string,
  { signal, config, authenticate }: StreamSignerOptions,
): Promise<boolean> => {
  try {
    const session = await context[CLIENT_INTERNAL].getSessionSigner?.({
      signal,
    })

    if (!session) {
      return false
    }

    const delegate = await fetchSignerAddress(session, signal)
    const end = await fetchDelegationEnd(
      context,
      { delegate, principal: taker, action: SigAuthAction.streamAuth },
      { signal, config },
    ).catch((error: unknown) => {
      if (authenticate || signal?.aborted) {
        throw error
      }

      return undefined
    })

    return end !== undefined && end > Date.now()
  } catch (error) {
    if (error instanceof AutosignError) {
      return false
    }

    throw error
  }
}

export const findStreamSigner = async (
  context: ClientContext,
  taker: string,
  options: StreamSignerOptions,
): Promise<TakerStreamParams['signer']> => {
  const { authenticate } = options

  if (!canSign(context) || authenticate === false) {
    return undefined
  }

  if (await maySessionSign(context, taker, options)) {
    return { context, signWith: SignWith.session }
  }

  if (!authenticate) {
    return undefined
  }

  const { type } = context[CLIENT_INTERNAL].signer

  if (type === 'cosmos-direct' || type === 'cosmos-amino') {
    throw invalid('authenticate', 'A Cosmos wallet can not sign the challenge')
  }

  return { context, signWith: SignWith.wallet }
}
