import * as v from 'valibot'
import { memoryVault } from './vault.js'
import { OnIneligible } from './types.js'
import { createReader } from './reader.js'
import { resolveConfig } from './config.js'
import { assertSignable } from '../tx/run.js'
import { warmUpSession } from '../tx/warmUp.js'
import { createGrantCache } from './grantCache.js'
import { executeTransaction } from '../tx/index.js'
import { confirmInclusion } from '../tx/broadcast.js'
import { assertTxOptions } from '../actions/schemas.js'
import { abortable, throwIfAborted } from '../tx/async.js'
import { findRevocable, encodeRevokes } from './grants.js'
import { validateMsgBatch } from '../actions/tx/schemas.js'
import { assertAccount } from '../signers/assertAccount.js'
import { createTxRouter, toRequestOptions } from './router.js'
import { mayGrantPay, feeGrantError } from '../tx/feeGrants.js'
import { getSignMode, assertWalletChain } from '../tx/signing.js'
import { createAddressSchema } from '../encoding/addressSchema.js'
import { validateFeeTerms, assertOtherFeePayer } from '../tx/fee-mode.js'
import { defineRoutingExtension } from '../extension/defineRoutingExtension.js'
import {
  deriveAutosignKey,
  generateEphemeralAutosignKey,
} from './derivation.js'
import {
  SignWith,
  ConfirmMode,
  FeeModeType,
  CLIENT_INTERNAL,
} from '../types/index.js'
import {
  connectSessionSigner,
  createGetSessionSigner,
  createGetSessionDirectSigner,
} from './sessionSigner.js'
import {
  invalid,
  validateInput,
  TransportError,
  AutosignVaultError,
  AutosignNotReadyError,
} from '../errors/index.js'
import type { GrantReason } from './grants.js'
import type { AutosignState } from './state.js'
import type { AutosignConfig } from './config.js'
import type { TxMsgs } from '../actions/tx/index.js'
import type { Session, AutosignReader } from './reader.js'
import type {
  AutosignDerivation,
  DeterministicAutosignDerivation,
} from './derivation.js'
import type {
  TxReceipt,
  Extension,
  EncodedMsg,
  RequestOptions,
  BroadcastHandle,
  InjectiveAddress,
  ExecuteTxOptions,
  SigningExtensionContext,
} from '../types/index.js'
import type {
  AutosignMsgs,
  AutosignSetup,
  AutosignOptions,
  AutosignMsgsContext,
  AutosignPlanRequest,
  AutosignReadActions,
  AutosignWriteActions,
  AutosignRevokeRequest,
} from './types.js'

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
    const { granter, sessionAddress } = validateInput(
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

type MsgsTxOptions = ExecuteTxOptions & { readonly msgs?: AutosignMsgs }

type ExtraMsgs =
  | readonly EncodedMsg[]
  | Extract<AutosignMsgs, (...args: never[]) => unknown>

type EncodedMsgsTxOptions = ExecuteTxOptions & { readonly msgs?: ExtraMsgs }

type GrantTarget = {
  readonly primaryAddress: InjectiveAddress
  readonly sessionAddress: InjectiveAddress
  readonly reasons: readonly GrantReason[]
  readonly extra?: ExtraMsgs
}

const isDeterministic = (
  derivation: AutosignDerivation,
): derivation is DeterministicAutosignDerivation =>
  derivation.version !== 'ephemeral'

const validateExtraMsgs = (msgs: TxMsgs): readonly EncodedMsg[] =>
  Array.isArray(msgs) && msgs.length === 0 ? [] : validateMsgBatch(msgs)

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

const bindWriteActions = (
  primary: SigningExtensionContext<AutosignState>,
  config: AutosignConfig,
): AutosignWriteActions => {
  const { cache, warmUps, setupRuns } = primary.state
  const reader = createReader(primary, config)
  const { grants, product, domainName, derivation } = config
  const readActions = bindReadActions(reader)

  const resolvePrimary = (signal?: AbortSignal): Promise<InjectiveAddress> =>
    primary.getAddress({ signal })

  const resolveSender = async (
    options: ExecuteTxOptions = {},
  ): Promise<InjectiveAddress> => {
    assertTxOptions(options)

    if (options.signWith === SignWith.session) {
      throw invalid(
        'signWith',
        'The primary wallet signs what the session is granted',
      )
    }

    const { signer, network } = primary
    const { transports, feeMode: defaultFeeMode } = primary[CLIENT_INTERNAL]
    const { feeMode = defaultFeeMode } = options

    validateFeeTerms(
      { signer, options, network, gateway: transports.web3Gateway },
      feeMode,
    )

    const address = await resolvePrimary(options.signal)

    assertOtherFeePayer(address, feeMode)

    return address
  }

  const encodeExtraMsgs = (msgs?: AutosignMsgs): ExtraMsgs | undefined => {
    if (msgs === undefined || typeof msgs === 'function') {
      return msgs
    }

    const { signer } = primary
    const type = signer.type === 'eip712' ? 'eip712' : 'cosmos'
    const encoded = validateExtraMsgs(msgs)

    assertSignable({ type, signMode: getSignMode(signer) }, encoded)

    return encoded
  }

  const assertPayable = ({
    msgs = [],
    feeMode,
  }: EncodedMsgsTxOptions): void => {
    const mode = feeMode ?? primary[CLIENT_INTERNAL].feeMode
    const mustPay =
      !isDeterministic(derivation) ||
      (typeof msgs !== 'function' && !mayGrantPay(msgs))

    if (
      mustPay &&
      mode.type === FeeModeType.feeGrant &&
      !mode.granter &&
      !mode.fallbackToDelegation
    ) {
      throw feeGrantError('notCovered')
    }
  }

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

    assertAccount(primaryAddress, key.primaryAddress)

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
    primaryAddress: InjectiveAddress,
    msgs: readonly EncodedMsg[],
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    if (msgs.length === 0) {
      return undefined
    }

    const change = cache.trackChange(primaryAddress)

    return executeTransaction(
      {
        [CLIENT_INTERNAL]: {
          ...primary[CLIENT_INTERNAL],
          txRouter: async (route) => ({ ...route, ...change }),
        },
      },
      msgs,
      options,
    )
  }

  const resolveExtraMsgs = async (
    msgs: ExtraMsgs = [],
    context: AutosignMsgsContext,
  ): Promise<readonly EncodedMsg[]> =>
    typeof msgs === 'function' ? validateExtraMsgs(await msgs(context)) : msgs

  const sendGrants = async (
    { extra, reasons, primaryAddress, sessionAddress }: GrantTarget,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    const { missing } = await reader.plan(
      primaryAddress,
      sessionAddress,
      toRequestOptions(options),
    )
    const grantMsgs = await reader.encodeGrants(
      missing.filter(({ reason }) => reasons.includes(reason)),
    )
    const extraMsgs = await resolveExtraMsgs(extra, {
      sessionAddress,
      granter: primaryAddress,
    })

    return sendFromPrimary(
      primaryAddress,
      [...grantMsgs, ...extraMsgs],
      options,
    )
  }

  const grantLocalSession = async (
    reasons: readonly GrantReason[],
    { msgs, ...options }: MsgsTxOptions = {},
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    const extra = encodeExtraMsgs(msgs)
    const primaryAddress = await resolveSender(options)
    const { address } = await reader.requireSession(primaryAddress)

    return sendGrants(
      { extra, reasons, primaryAddress, sessionAddress: address },
      options,
    )
  }

  const runSetup = async (
    primaryAddress: InjectiveAddress,
    { msgs: extra, ...options }: EncodedMsgsTxOptions = {},
  ): Promise<AutosignSetup> => {
    const session = await findUsableSession(primaryAddress)

    if (!session) {
      assertPayable({ ...options, msgs: extra })
      await assertWalletChain(primary.signer, primary.network, options.signal)
    }

    const sessionAddress =
      session?.address ?? (await deriveSession(primaryAddress, options.signal))
    const tx = await sendGrants(
      {
        extra,
        primaryAddress,
        sessionAddress,
        reasons: ['missing', 'expiring'],
      },
      options,
    )

    return { sessionAddress, ...(tx && { tx }) }
  }

  const startSetup = (
    primaryAddress: InjectiveAddress,
    options?: EncodedMsgsTxOptions,
  ): Promise<AutosignSetup> => {
    const result = runSetup(primaryAddress, options).finally(() =>
      setupRuns.delete(primaryAddress),
    )

    setupRuns.set(primaryAddress, { result, signal: options?.signal })

    return result
  }

  const shareSetup = async (
    primaryAddress: InjectiveAddress,
    options?: ExecuteTxOptions,
  ): Promise<AutosignSetup> => {
    const running = setupRuns.get(primaryAddress)

    if (!running) {
      return startSetup(primaryAddress, options)
    }

    try {
      return await applyConfirmMode(
        await abortable(running.result, options?.signal),
        options,
      )
    } catch (error) {
      if (
        running.signal?.aborted &&
        !options?.signal?.aborted &&
        error instanceof TransportError
      ) {
        return shareSetup(primaryAddress, options)
      }

      throw error
    }
  }

  const queueSetup = async (
    primaryAddress: InjectiveAddress,
    options: EncodedMsgsTxOptions,
  ): Promise<AutosignSetup> => {
    const { signal } = options
    let running = setupRuns.get(primaryAddress)

    while (running) {
      await abortable(running.result, signal).catch(() =>
        throwIfAborted(signal),
      )
      running = setupRuns.get(primaryAddress)
    }

    return startSetup(primaryAddress, options)
  }

  const setup = async (options: MsgsTxOptions = {}): Promise<AutosignSetup> => {
    const { msgs, ...txOptions } = options
    const extra = encodeExtraMsgs(msgs)
    const primaryAddress = await resolveSender(txOptions)

    return extra
      ? queueSetup(primaryAddress, { ...txOptions, msgs: extra })
      : shareSetup(primaryAddress, txOptions)
  }

  const runWarmUp = async (
    primaryAddress: InjectiveAddress,
    options?: RequestOptions,
  ): Promise<void> => {
    const { signer } = await reader.requireSession(primaryAddress)
    const internals = primary[CLIENT_INTERNAL]
    const feeMode = config.feeMode ?? internals.feeMode
    const [snapshot, commit] = await Promise.all([
      reader.fetchSnapshot(primaryAddress, options),
      warmUpSession(
        { [CLIENT_INTERNAL]: { ...internals, signer, feeMode } },
        options,
      ),
    ])

    cache.keep(snapshot)
    commit()
  }

  const warmUp = async ({
    signal,
    ...options
  }: RequestOptions = {}): Promise<void> => {
    const primaryAddress = await resolvePrimary(signal)
    const known = warmUps.get(primaryAddress)

    if (known) {
      return abortable(known, signal)
    }

    const running = runWarmUp(primaryAddress, options).finally(() => {
      if (warmUps.get(primaryAddress) === running) {
        warmUps.delete(primaryAddress)
      }
    })

    warmUps.set(primaryAddress, running)

    return abortable(running, signal)
  }

  const requireRevoked = async (
    granter: InjectiveAddress,
    msgs?: ExtraMsgs,
  ): Promise<InjectiveAddress> => {
    if (!msgs) {
      return (await reader.requireSession(granter)).address
    }

    const session = await reader.findSession(granter)

    if (!session) {
      throw new AutosignNotReadyError(
        `There is no session key for ${granter} on this device. Pass the \`sessionAddress\` to revoke`,
      )
    }

    return session.address
  }

  const revoke = async (
    request: AutosignRevokeRequest = {},
    { msgs, ...options }: MsgsTxOptions = {},
  ): Promise<TxReceipt | BroadcastHandle | undefined> => {
    const input = validateInput(createRevokeRequestSchema(), request)
    const extra = encodeExtraMsgs(msgs)
    const granter = await resolveSender(options)
    const sessionAddress =
      input.sessionAddress ?? (await requireRevoked(granter, extra))
    const live = await reader.fetchGrants(granter, toRequestOptions(options))
    const revokeMsgs = await encodeRevokes(
      primary,
      granter,
      findRevocable(live, grants, sessionAddress),
    )
    const extraMsgs = await resolveExtraMsgs(extra, { granter, sessionAddress })

    return sendFromPrimary(granter, [...revokeMsgs, ...extraMsgs], options)
  }

  return {
    deriveKey: async (options) => ({
      sessionAddress: await deriveSession(
        await resolvePrimary(options?.signal),
        options?.signal,
      ),
    }),
    warmUp,
    getSessionSigner: () => connectSessionSigner(primary, reader),
    setup: (options?: MsgsTxOptions): Promise<any> => setup(options),
    revoke: (
      request?: AutosignRevokeRequest,
      options?: MsgsTxOptions,
    ): Promise<any> => revoke(request, options),
    grant: (options?: MsgsTxOptions): Promise<any> =>
      grantLocalSession(['missing', 'expiring'], options),
    renew: (options?: MsgsTxOptions): Promise<any> =>
      grantLocalSession(['expiring'], options),
    getSessionAddress: async (primaryAddress?: string) =>
      readActions.getSessionAddress(primaryAddress ?? (await resolvePrimary())),
    clearLocalKey: async (primaryAddress?: string) =>
      readActions.clearLocalKey(primaryAddress ?? (await resolvePrimary())),
    planGrants: async (
      request: Partial<AutosignPlanRequest> = {},
      options?: RequestOptions,
    ) => {
      const input = validateInput(createSignerPlanRequestSchema(), request)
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
 * again. Everything else about the client stays the same: messages are still sent
 * from the primary wallet.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ signer })
 *   .extend(tx())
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
 * await client.tx.send(msg)
 * ```
 *
 * @throws `ValidationError` when the options are invalid
 */
export const autosign = (
  options: AutosignOptions,
): Extension<'autosign', AutosignReadActions, AutosignWriteActions> => {
  const config = resolveConfig(options)

  return defineRoutingExtension({
    name: 'autosign',
    state: (): AutosignState => ({
      warmUps: new Map(),
      setupRuns: new Map(),
      cache: createGrantCache(config.now),
      vault: config.vault ?? memoryVault(),
    }),
    read: (context) => bindReadActions(createReader(context, config)),
    write: (context) => bindWriteActions(context, config),
    routing: (context) => {
      const reader = createReader(context, config)

      return {
        txRouter: createTxRouter(reader, config),
        canFallBackToWallet: config.onIneligible !== OnIneligible.throw,
        getSessionSigner: createGetSessionSigner(context, reader),
        getSessionDirectSigner: createGetSessionDirectSigner(context, reader),
      }
    },
  })
}
