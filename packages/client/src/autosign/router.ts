import { OnIneligible } from './types.js'
import { spendGrants } from './eligibility.js'
import { prepareExec } from '../actions/authz/index.js'
import { resolveSignerAddress } from '../actions/context.js'
import { FeeModeType, CLIENT_INTERNAL } from '../types/index.js'
import { AutosignError, AutosignIneligibleError } from '../errors/index.js'
import type { AutosignConfig } from './config.js'
import type { GrantSnapshot } from './grantCache.js'
import type { Session, AutosignReader } from './reader.js'
import type {
  TxRoute,
  RoutedTx,
  TxRouter,
  EncodedMsg,
  RequestOptions,
  ExecuteTxOptions,
} from '../types/index.js'

export const toRequestOptions = ({
  signal,
  headers,
  timeout,
}: ExecuteTxOptions = {}): RequestOptions => ({ signal, headers, timeout })

export const createTxRouter = (
  { cache, requireSession }: AutosignReader,
  { now, feeMode: sessionFeeMode, onIneligible }: AutosignConfig,
): TxRouter => {
  const findUsableSession = async (
    primaryAddress: string,
  ): Promise<Session | AutosignError> => {
    try {
      return await requireSession(primaryAddress)
    } catch (error) {
      if (error instanceof AutosignError) {
        return error
      }

      throw error
    }
  }

  const findCoveringGrants = async (
    msgs: readonly EncodedMsg[],
    primaryAddress: string,
    sessionAddress: string,
    options: RequestOptions,
  ) => {
    const spend = (snapshot: GrantSnapshot) => {
      const { remaining, eligibility } = spendGrants(
        msgs,
        snapshot.grants,
        sessionAddress,
        now(),
      )

      return { eligibility, snapshot, rest: { ...snapshot, grants: remaining } }
    }

    const cached = cache.take(primaryAddress)
    const known = cached && spend(cached)

    return known?.eligibility.eligible
      ? known
      : spend(await cache.fetch(primaryAddress, options))
  }

  return async (route): Promise<RoutedTx> => {
    const { msgs, options, context } = route
    const internals = context[CLIENT_INTERNAL]
    const feeMode = sessionFeeMode ?? internals.feeMode
    const decline = (error: Error): TxRoute => {
      if (onIneligible === OnIneligible.throw) {
        throw error
      }

      return route
    }

    const primaryAddress = await resolveSignerAddress(
      context,
      'signer',
      options.signal,
    )
    const session = await findUsableSession(primaryAddress)

    if (session instanceof AutosignError) {
      return decline(session)
    }

    if ((options.feeMode ?? feeMode).type === FeeModeType.feePayer) {
      return decline(
        new AutosignIneligibleError(
          'A fee payer signs for the primary wallet, not for the session',
        ),
      )
    }

    const { rest, snapshot, eligibility } = await findCoveringGrants(
      msgs,
      primaryAddress,
      session.address,
      toRequestOptions(options),
    )

    if (!eligibility.eligible) {
      cache.keep(snapshot)

      return decline(new AutosignIneligibleError(eligibility.reason))
    }

    const lease = cache.startSend(rest)

    return {
      options,
      msgs: [await prepareExec(context, { msgs, grantee: session.address })],
      onOutcome: (outcome) =>
        outcome === 'accepted' ? lease.finish() : lease.invalidate(),
      context: {
        [CLIENT_INTERNAL]: {
          ...internals,
          feeMode,
          signer: session.signer,
        },
      },
    }
  }
}
