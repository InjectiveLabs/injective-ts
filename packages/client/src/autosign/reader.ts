import { accessVault } from './vault.js'
import { createGrantCache } from './grantCache.js'
import { toSessionAddress } from './derivation.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { fromPrivateKey } from '../signers/local.js'
import { prepareGrant } from '../actions/authz/index.js'
import { normalizeAddress } from '../encoding/address.js'
import { diffGrants, fetchGranterGrants } from './grants.js'
import { AutosignVaultError, AutosignNotReadyError } from '../errors/index.js'
import type { AutosignPlan } from './types.js'
import type { AutosignConfig } from './config.js'
import type { AutosignVaultEntry } from './vault.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type { GrantPlan, ResolvedGrantSpec } from './grants.js'
import type {
  EncodedMsg,
  ClientContext,
  RequestOptions,
  InjectiveAddress,
  CosmosDirectSigner,
} from '../types/index.js'

export type Session = {
  readonly address: InjectiveAddress
  readonly signer: CosmosDirectSigner
}

const toSession = (entry: AutosignVaultEntry): Promise<Session> =>
  accessVault(
    'The stored session key is corrupt',
    async () => {
      const signer = fromPrivateKey(entry.privateKey)
      const address = toSessionAddress(entry.privateKey)

      if (address !== normalizeAddress(entry.sessionAddress)) {
        throw new AutosignVaultError(
          'The stored session key does not match its address',
          { isCorrupt: true },
        )
      }

      return { signer, address }
    },
    { isCorrupt: true },
  )

export const createReader = (
  context: ClientContext,
  config: AutosignConfig,
) => {
  const { now, vault, product, grants: required } = config
  const network = config.network ?? context[CLIENT_INTERNAL].network.name
  const cache = createGrantCache(
    (granter, options) => fetchGranterGrants(context, granter, options),
    now,
  )

  const toVaultKey = (primaryAddress: string) => ({
    product,
    network,
    primaryAddress: normalizeAddress(primaryAddress),
  })

  const findSession = async (
    primaryAddress: string,
  ): Promise<Session | undefined> => {
    const key = toVaultKey(primaryAddress)
    const entry = await accessVault('The session key could not be read', () =>
      vault.get(key),
    )

    return entry && toSession(entry)
  }

  const requireSession = async (primaryAddress: string): Promise<Session> => {
    const session = await findSession(primaryAddress)

    if (!session) {
      throw new AutosignNotReadyError(
        `There is no session key for ${primaryAddress} on this device`,
      )
    }

    return session
  }

  const storeKey = async (
    primaryAddress: string,
    privateKey: Uint8Array,
  ): Promise<InjectiveAddress> => {
    const sessionAddress = toSessionAddress(privateKey)

    await accessVault('The session key could not be stored', () =>
      vault.set(toVaultKey(primaryAddress), {
        privateKey,
        primaryAddress,
        sessionAddress,
      }),
    )
    cache.clear()

    return sessionAddress
  }

  const clearLocalKey = async (primaryAddress: string): Promise<void> => {
    const key = toVaultKey(primaryAddress)

    cache.clear()
    await accessVault('The session key could not be deleted', () =>
      vault.delete(key),
    )
  }

  const fetchGrants = async (
    granter: string,
    options?: RequestOptions,
  ): Promise<readonly AuthzGrant[]> => {
    const snapshot = await cache.fetch(granter, options)

    cache.keep(snapshot)

    return snapshot.grants
  }

  const plan = async (
    granter: string,
    sessionAddress: string,
    options?: RequestOptions,
  ): Promise<GrantPlan> =>
    diffGrants({
      granter,
      required,
      now: now(),
      sessionAddress,
      grantDurationSeconds: config.grantDurationSeconds,
      existing: await fetchGrants(granter, options),
      renewThresholdSeconds: config.renewThresholdSeconds,
    })

  const encodeGrants = (
    specs: readonly ResolvedGrantSpec[],
  ): Promise<EncodedMsg[]> =>
    Promise.all(
      specs.map(({ granter, grantee, expiration, authorization }) =>
        prepareGrant(context, { granter, grantee, expiration, authorization }),
      ),
    )

  const planWithMsgs = async (
    granter: string,
    sessionAddress: string,
    options?: RequestOptions,
  ): Promise<AutosignPlan> => {
    const session = normalizeAddress(sessionAddress)
    const grantPlan = await plan(normalizeAddress(granter), session, options)

    return {
      ...grantPlan,
      sessionAddress: session,
      msgs: await encodeGrants(grantPlan.missing),
    }
  }

  return {
    plan,
    cache,
    network,
    storeKey,
    findSession,
    fetchGrants,
    encodeGrants,
    planWithMsgs,
    clearLocalKey,
    requireSession,
  }
}

export type AutosignReader = ReturnType<typeof createReader>
