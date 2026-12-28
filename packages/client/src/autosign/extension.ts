import * as v from 'valibot'
import { createReader } from './reader.js'
import { abortable } from '../tx/async.js'
import { resolveConfig } from './config.js'
import { executeTransaction } from '../tx/index.js'
import { confirmInclusion } from '../tx/broadcast.js'
import { findRevocable, encodeRevokes } from './grants.js'
import { createTxRouter, toRequestOptions } from './router.js'
import { assertTxOptions, createAddressSchema } from '../actions/schemas.js'
import { ConfirmMode, CLIENT_PATCH, CLIENT_INTERNAL } from '../types/index.js'
import { isSigningContext, resolveSignerAddress } from '../actions/context.js'
import {
  deriveAutosignKey,
  generateEphemeralAutosignKey,
} from './derivation.js'
import {
  SignerError,
  parseUserInput,
  AutosignVaultError,
} from '../errors/index.js'
import type { GrantReason } from './grants.js'
import type { AutosignConfig } from './config.js'
import type { Session, AutosignReader } from './reader.js'
import type {
  AutosignDerivation,
  DeterministicAutosignDerivation,
} from './derivation.js'
import type {
  AutosignSetup,
  AutosignOptions,
  AutosignReadScope,
  AutosignPlanRequest,
  AutosignReadActions,
  AutosignWriteActions,
  AutosignSigningScope,
  AutosignRevokeRequest,
} from './types.js'
import type {
  TxReceipt,
  EncodedMsg,
  ClientPatch,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
  ClientDecorator,
  InjectiveAddress,
  ExecuteTxOptions,
  SigningClientContext,
} from '../types/index.js'

const createPlanRequestSchema = () =>
  v.object({
    granter: createAddressSchema(),
    sessionAddress: v.optional(createAddressSchema()),
  })

const createSignerPlanRequestSchema = () =>
  v.object({
    granter: v.optional(createAddressSchema()),
    sessionAddress: v.optional(createAddressSchema()),
  })

const createRevokeRequestSchema = () =>
  v.object({ sessionAddress: v.optional(createAddressSchema()) })

const bindReadActions = (reader: AutosignReader): AutosignReadActions => ({
  clearLocalKey: (primaryAddress) => reader.clearLocalKey(primaryAddress),
  getSessionAddress: async (primaryAddress) =>
    (await reader.findSession(primaryAddress))?.address,
  planGrants: async (request, options) => {
    const { granter, sessionAddress } = parseUserInput(
      createPlanRequestSchema(),
      request,
    )

    return reader.planWithMsgs(
      granter,
      sessionAddress ?? (await reader.requireSession(granter)).address,
      options,
    )
  },
})

type SetupRun = {
  readonly signal?: AbortSignal
  readonly result: Promise<AutosignSetup>
}

type SetupRuns = Map<string, SetupRun>

type GrantTarget = {
  readonly primaryAddress: InjectiveAddress
  readonly sessionAddress: InjectiveAddress
  readonly reasons: readonly GrantReason[]
}

const isDeterministic = (
  derivation: AutosignDerivation,
): derivation is DeterministicAutosignDerivation =>
  derivation.version !== 'ephemeral'

const isHandle = (tx: TxReceipt | BroadcastHandle): tx is BroadcastHandle =>
  'waitForInclusion' in tx

const applyConfirmMode = async (
  { tx, ...session }: AutosignSetup,
  { signal, confirm, timeout }: ExecuteTxOptions = {},
): Promise<AutosignSetup> => {
  if (!tx) {
    return session
  }

  if (confirm === ConfirmMode.broadcast) {
    return {
      ...session,
      tx: isHandle(tx)
        ? tx
        : { txHash: tx.txHash, waitForInclusion: async () => tx },
    }
  }

  return {
    ...session,
    tx: isHandle(tx) ? await confirmInclusion(tx, { signal, timeout }) : tx,
  }
}

const bindSigningActions = (
  primary: SigningClientContext,
  config: AutosignConfig,
  reader: AutosignReader,
  setupRuns: SetupRuns,
): AutosignReadActions & AutosignWriteActions => {
  const { cache } = reader
  const { grants, product, domainName, derivation } = config
  const readActions = bindReadActions(reader)

  const resolvePrimary = (signal?: AbortSignal): Promise<InjectiveAddress> =>
    resolveSignerAddress(primary, 'signer', signal)

  const derivePrivateKey = async (
    primaryAddress: InjectiveAddress,
    signal?: AbortSignal,
  ): Promise<Uint8Array> => {
    if (!isDeterministic(derivation)) {
      return generateEphemeralAutosignKey()
    }

    const key = await deriveAutosignKey(
      primary,
      { product, domainName, derivation, network: reader.network },
      { signal },
    )

    if (key.primaryAddress !== primaryAddress) {
      throw new SignerError(
        `The account of the wallet changed from ${primaryAddress} to ` +
          `${key.primaryAddress} in the meantime`,
      )
    }

    return key.privateKey
  }

  const deriveSession = async (
    primaryAddress: InjectiveAddress,
    signal?: AbortSignal,
  ): Promise<InjectiveAddress> =>
    reader.storeKey(
      primaryAddress,
      await derivePrivateKey(primaryAddress, signal),
    )

  const canReplace = (error: unknown): boolean =>
    error instanceof AutosignVaultError &&
    error.isCorrupt &&
    isDeterministic(derivation)

  const findUsableSession = async (
    primaryAddress: string,
  ): Promise<Session | undefined> => {
    try {
      return await reader.findSession(primaryAddress)
    } catch (error) {
      if (canReplace(error)) {
        return undefined
      }

      throw error
    }
  }

  const sendFromPrimary = async (
    msgs: readonly EncodedMsg[],
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    if (msgs.length === 0) {
      return undefined
    }

    try {
      return await executeTransaction(primary, msgs, options)
    } finally {
      cache.clear()
    }
  }

  const sendGrants = async (
    { reasons, primaryAddress, sessionAddress }: GrantTarget,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    const { missing } = await reader.plan(
      primaryAddress,
      sessionAddress,
      toRequestOptions(options),
    )
    const msgs = await reader.encodeGrants(
      missing.filter(({ reason }) => reasons.includes(reason)),
    )

    return sendFromPrimary(msgs, options)
  }

  const grantLocalSession = async (
    reasons: readonly GrantReason[],
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    assertTxOptions(options)

    const primaryAddress = await resolvePrimary(options?.signal)
    const { address } = await reader.requireSession(primaryAddress)

    return sendGrants(
      { reasons, primaryAddress, sessionAddress: address },
      options,
    )
  }

  const runSetup = async (
    primaryAddress: InjectiveAddress,
    options?: ExecuteTxOptions,
  ): Promise<AutosignSetup> => {
    const session = await findUsableSession(primaryAddress)
    const sessionAddress =
      session?.address ?? (await deriveSession(primaryAddress, options?.signal))
    const tx = await sendGrants(
      { primaryAddress, sessionAddress, reasons: ['missing', 'expiring'] },
      options,
    )

    return { sessionAddress, ...(tx && { tx }) }
  }

  const startSetup = (
    runKey: string,
    primaryAddress: InjectiveAddress,
    options?: ExecuteTxOptions,
  ): Promise<AutosignSetup> => {
    const result = runSetup(primaryAddress, options).finally(() =>
      setupRuns.delete(runKey),
    )

    setupRuns.set(runKey, { result, signal: options?.signal })

    return result
  }

  const shareSetup = async (
    primaryAddress: InjectiveAddress,
    options?: ExecuteTxOptions,
  ): Promise<AutosignSetup> => {
    const { network } = primary[CLIENT_INTERNAL]
    const runKey = `${network.chainId} ${network.endpoints.grpc} ${primaryAddress}`
    const running = setupRuns.get(runKey)

    if (!running) {
      return startSetup(runKey, primaryAddress, options)
    }

    try {
      return await applyConfirmMode(
        await abortable(running.result, options?.signal),
        options,
      )
    } catch (error) {
      if (running.signal?.aborted && !options?.signal?.aborted) {
        return shareSetup(primaryAddress, options)
      }

      throw error
    }
  }

  const setup = async (options?: ExecuteTxOptions): Promise<AutosignSetup> => {
    assertTxOptions(options)

    return shareSetup(await resolvePrimary(options?.signal), options)
  }

  const revoke = async (
    request: AutosignRevokeRequest = {},
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    const input = parseUserInput(createRevokeRequestSchema(), request)

    assertTxOptions(options)

    const granter = await resolvePrimary(options?.signal)
    const sessionAddress =
      input.sessionAddress ?? (await reader.requireSession(granter)).address
    const live = await reader.fetchGrants(granter, toRequestOptions(options))
    const msgs = await encodeRevokes(
      primary,
      granter,
      findRevocable(live, grants, sessionAddress),
    )

    return sendFromPrimary(msgs, options)
  }

  return {
    deriveKey: async (options) => ({
      sessionAddress: await deriveSession(
        await resolvePrimary(options?.signal),
        options?.signal,
      ),
    }),
    setup: (options?: ExecuteTxOptions): Promise<any> => setup(options),
    revoke: (
      request?: AutosignRevokeRequest,
      options?: ExecuteTxOptions,
    ): Promise<any> => revoke(request, options),
    grant: (options?: ExecuteTxOptions): Promise<any> =>
      grantLocalSession(['missing', 'expiring'], options),
    renew: (options?: ExecuteTxOptions): Promise<any> =>
      grantLocalSession(['expiring'], options),
    getSessionAddress: async (primaryAddress?: string) =>
      readActions.getSessionAddress(primaryAddress ?? (await resolvePrimary())),
    clearLocalKey: async (primaryAddress?: string) =>
      readActions.clearLocalKey(primaryAddress ?? (await resolvePrimary())),
    planGrants: async (
      request: Partial<AutosignPlanRequest> = {},
      options?: RequestOptions,
    ) => {
      const input = parseUserInput(createSignerPlanRequestSchema(), request)
      const granter = input.granter ?? (await resolvePrimary(options?.signal))

      return readActions.planGrants({ ...input, granter }, options)
    },
    status: async (options) => {
      const primaryAddress = await resolvePrimary(options?.signal)
      const session = await reader.findSession(primaryAddress)

      if (!session) {
        return {
          enabled: false,
          needsSetup: true,
          activeGrants: [],
          missingGrants: [],
          hasLocalKey: false,
          needsRenewal: false,
        }
      }

      const { active, missing, ...state } = await reader.plan(
        primaryAddress,
        session.address,
        options,
      )

      return {
        ...state,
        hasLocalKey: true,
        activeGrants: active,
        missingGrants: missing,
        enabled: !state.needsSetup,
        sessionAddress: session.address,
      }
    },
  }
}

/**
 * Adds `client.autosign`, and lets a session key on this device sign the
 * transactions that the primary wallet granted it, without asking the wallet
 * again. Everything else about the client stays the same: `client.bank.send`
 * still sends from the primary wallet.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ signer })
 *   .extend(bank())
 *   .extend(
 *     autosign({
 *       vault: indexedDbVault(),
 *       feeMode: { type: 'feeGrant', fallbackToDelegation: true },
 *       grants: [
 *         {
 *           authorization: {
 *             type: 'generic',
 *             msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
 *           },
 *         },
 *       ],
 *     }),
 *   )
 *
 * await client.autosign.setup()
 * await client.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })
 * ```
 *
 * @throws `ValidationError` when the options are invalid
 */
export const autosign = (
  options: AutosignOptions,
): ClientDecorator<AutosignReadScope, AutosignSigningScope> => {
  const config = resolveConfig(options)
  const setupRuns: SetupRuns = new Map()

  function decorate(
    context: SigningClientContext,
  ): AutosignSigningScope & ClientPatch
  function decorate(context: ClientContext): AutosignReadScope & ClientPatch
  function decorate(context: ClientContext): AutosignReadScope & ClientPatch {
    const reader = createReader(context, config)

    if (!isSigningContext(context)) {
      return { autosign: bindReadActions(reader) }
    }

    const primary: SigningClientContext = {
      [CLIENT_INTERNAL]: { ...context[CLIENT_INTERNAL], txRouter: undefined },
    }

    return {
      autosign: bindSigningActions(primary, config, reader, setupRuns),
      [CLIENT_PATCH]: { txRouter: createTxRouter(reader, config) },
    }
  }

  return decorate
}
