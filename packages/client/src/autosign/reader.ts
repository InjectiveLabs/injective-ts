import { accessVault } from './vault.js'
import { toSessionAddress } from './derivation.js'
import { fromPrivateKey } from '../signers/local.js'
import { prepareGrant } from '../actions/authz/index.js'
import { normalizeAddress } from '../encoding/address.js'
import { diffGrants, fetchGranterGrants } from './grants.js'
import { AutosignVaultError, AutosignNotReadyError } from '../errors/index.js'
import type { AutosignPlan } from './types.js'
import type { AutosignState } from './state.js'
import type { AutosignConfig } from './config.js'
import type { GrantSnapshot } from './grantCache.js'
import type { AutosignVaultEntry } from './vault.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type { GrantPlan, ResolvedGrantSpec } from './grants.js'
import type {
  EncodedMsg,
  Eip712Signer,
  RequestOptions,
  ExtensionContext,
  InjectiveAddress,
  CosmosDirectSigner,
} from '../types/index.js'

export type Session = {
  readonly address: InjectiveAddress
  readonly signer: CosmosDirectSigner
  readonly createOffchainSigner: () => Eip712Signer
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

      return {
        signer,
        address,
        createOffchainSigner: () =>
          fromPrivateKey(entry.privateKey, { mode: 'eip712' }),
      }
    },
    { isCorrupt: true },
  )

export const createReader = (
  context: ExtensionContext<AutosignState>,
  config: AutosignConfig,
) => {
  const { cache, vault, warmUps } = context.state
  const { now, product, grants: required } = config
  const network = config.network ?? context.network.name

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
    const key = toVaultKey(primaryAddress)
    const sessionAddress = toSessionAddress(privateKey)

    await accessVault('The session key could not be stored', () =>
      vault.set(key, { privateKey, primaryAddress, sessionAddress }),
    )
    cache.clear(key.primaryAddress)
    warmUps.delete(key.primaryAddress)

    return sessionAddress
  }

  const clearLocalKey = async (primaryAddress: string): Promise<void> => {
    const key = toVaultKey(primaryAddress)

    cache.clear(key.primaryAddress)
    await accessVault('The session key could not be deleted', () =>
      vault.delete(key),
    )
    warmUps.delete(key.primaryAddress)
  }

  const fetchSnapshot = (
    granter: string,
    options?: RequestOptions,
  ): Promise<GrantSnapshot> =>
    cache.load(granter, () => fetchGranterGrants(context, granter, options))

  const fetchGrants = async (
    granter: string,
    options?: RequestOptions,
  ): Promise<readonly AuthzGrant[]> => {
    const snapshot = await fetchSnapshot(granter, options)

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
    fetchSnapshot,
    encodeGrants,
    planWithMsgs,
    clearLocalKey,
    requireSession,
  }
}

export type AutosignReader = ReturnType<typeof createReader>
