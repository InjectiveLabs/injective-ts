import { missingSession } from '../tx/session.js'
import { RfqSetupRequiredError } from './errors.js'
import { invalid, AutosignError } from '../errors/index.js'
import { fetchSignerAddress } from '../tx/signerAddress.js'
import { SignWith, CLIENT_INTERNAL } from '../types/index.js'
import { SigAuthAction, fetchDelegationEnd } from './sigAuth.js'
import { resolveSigningChain } from '../actions/signer/resolveSigningChain.js'
import type { RfqRequestOptions } from './service.js'
import type { RfqDelegationItem } from './setupTypes.js'
import type { SigningClientContext } from '../types/index.js'

export type OffchainSigner = {
  readonly signWith: SignWith
  readonly evmChainId: number
  readonly usableUntil: number
}

type OffchainSignerRequest = {
  readonly taker: string
  readonly feature: RfqDelegationItem['feature']
  readonly until: number
}

const findSession = async (
  context: SigningClientContext,
  { taker, until, feature }: OffchainSignerRequest,
  options: RfqRequestOptions,
): Promise<OffchainSigner | AutosignError | RfqSetupRequiredError> => {
  const { network, getSessionSigner } = context[CLIENT_INTERNAL]

  if (!getSessionSigner) {
    throw missingSession()
  }

  try {
    const session = await getSessionSigner({ signal: options.signal })
    const delegate = await fetchSignerAddress(session, options.signal)
    const usableUntil = await fetchDelegationEnd(
      context,
      { delegate, principal: taker, action: SigAuthAction[feature] },
      options,
    )

    if (usableUntil !== undefined && usableUntil >= until) {
      return {
        usableUntil,
        signWith: SignWith.session,
        evmChainId: network.evmChainId,
      }
    }

    const reason = usableUntil === undefined ? 'missing' : 'expiring'

    return new RfqSetupRequiredError(
      'The session may not sign this for the account',
      { missing: [{ type: 'delegation', feature, delegate, reason }] },
    )
  } catch (error) {
    if (error instanceof AutosignError) {
      return error
    }

    throw error
  }
}

export const resolveOffchainSigner = async (
  context: SigningClientContext,
  request: OffchainSignerRequest,
  options: RfqRequestOptions & { readonly signWith?: SignWith },
): Promise<OffchainSigner> => {
  const { signal, signWith } = options
  const { signer, getSessionSigner, canFallBackToWallet } =
    context[CLIENT_INTERNAL]
  const isCosmos =
    signer.type === 'cosmos-direct' || signer.type === 'cosmos-amino'

  if (
    signWith === SignWith.session ||
    (signWith !== SignWith.wallet && getSessionSigner)
  ) {
    const session = await findSession(context, request, options)

    if (!(session instanceof Error)) {
      return session
    }

    if (isCosmos || signWith === SignWith.session || !canFallBackToWallet) {
      throw session
    }
  }

  if (isCosmos) {
    throw invalid(
      'signer',
      'A Cosmos wallet can not sign this. Use a session that was authorized to',
    )
  }

  return {
    usableUntil: Infinity,
    signWith: SignWith.wallet,
    evmChainId: await resolveSigningChain(context, {
      signal,
      signWith: SignWith.wallet,
    }),
  }
}
