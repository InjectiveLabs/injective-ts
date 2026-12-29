import { invalid } from '../errors/index.js'
import { EXTENSION, CLIENT_INTERNAL, SESSION_ROUTING } from '../types/index.js'
import {
  createExtensionContext,
  createSigningExtensionContext,
} from './extensionContext.js'
import type { SequenceManager } from '../tx/sequence.js'
import type { ExtensionInternals } from './extensionContext.js'
import type {
  Signer,
  Extension,
  ClientContext,
  NetworkConfig,
  SessionRouting,
  RoutingExtension,
} from '../types/index.js'

type AttachedExtension = {
  readonly extension: Extension
  readonly state: unknown
}

type BaseClientInternals = ExtensionInternals & {
  readonly sequenceManager?: SequenceManager
  readonly hasDefaultGrpc: boolean
  readonly hasDefaultGateway: boolean
  readonly extensions: readonly AttachedExtension[]
}

type Scopes = Readonly<Record<string, object>>

export type AnyClient = ClientContext & {
  readonly network: NetworkConfig
  extend(extension: Extension): any
  withSigner(signer: Signer): any
}

const isRouting = (extension: Extension): extension is RoutingExtension =>
  SESSION_ROUTING in extension

const hasSigner = <Internals extends { readonly signer?: Signer }>(
  internals: Internals,
): internals is Internals & { readonly signer: Signer } =>
  internals.signer !== undefined

const bindScope = (
  internals: BaseClientInternals,
  { state, extension: { [EXTENSION]: definition } }: AttachedExtension,
): object => ({
  ...definition.read?.(createExtensionContext(internals, state)),
  ...(hasSigner(internals) &&
    definition.write?.(createSigningExtensionContext(internals, state))),
})

const createSessionRouting = (
  internals: BaseClientInternals,
): SessionRouting | undefined => {
  if (!hasSigner(internals)) {
    return undefined
  }

  for (const { state, extension } of internals.extensions) {
    if (isRouting(extension)) {
      return extension[SESSION_ROUTING](
        createSigningExtensionContext(internals, state),
      )
    }
  }

  return undefined
}

const rebuildClient = (internals: BaseClientInternals): AnyClient => {
  const unrouted = {
    ...internals,
    txRouter: undefined,
    getSessionSigner: undefined,
    getSessionDirectSigner: undefined,
    canFallBackToWallet: undefined,
  }
  const routed = { ...unrouted, ...createSessionRouting(unrouted) }

  return buildClient(
    routed,
    Object.fromEntries(
      internals.extensions.map((attached) => [
        attached.extension.name,
        bindScope(isRouting(attached.extension) ? unrouted : routed, attached),
      ]),
    ),
  )
}

const assertAttachable = (
  client: AnyClient,
  { extensions }: BaseClientInternals,
  extension: Extension,
): void => {
  if (!extension?.[EXTENSION]) {
    throw invalid('extension', 'Expected what `defineExtension` returns')
  }

  const { name } = extension

  if (Object.hasOwn(client, name)) {
    throw invalid(name, `The client already has a property named "${name}"`)
  }

  const router = extensions.find((attached) => isRouting(attached.extension))

  if (router && isRouting(extension)) {
    throw invalid(
      name,
      `"${router.extension.name}" already routes the transactions of the client`,
    )
  }
}

export const buildClient = (
  internals: BaseClientInternals,
  scopes: Scopes = {},
): AnyClient => {
  const { network, extensions } = internals
  const client = {
    ...scopes,
    network,
    extend: (extension: Extension) => {
      assertAttachable(client, internals, extension)

      const state = extension[EXTENSION].state?.({ network })
      const attached = { state, extension }
      const extended = { ...internals, extensions: [...extensions, attached] }

      return isRouting(extension)
        ? rebuildClient(extended)
        : buildClient(extended, {
            ...scopes,
            [extension.name]: bindScope(internals, attached),
          })
    },
    withSigner: (signer: Signer) => {
      if (!signer) {
        throw invalid('signer', 'A signer is required')
      }

      return rebuildClient({ ...internals, signer })
    },
  } as AnyClient

  return Object.defineProperty(client, CLIENT_INTERNAL, {
    value: internals,
    enumerable: false,
  })
}
