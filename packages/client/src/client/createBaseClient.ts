import { invalid } from '../errors/index.js'
import { createGrpcTransport } from '../transport/index.js'
import { mainnet, CLIENT_PATCH, CLIENT_INTERNAL } from '../types/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { SequenceManager } from '../tx/sequence.js'
import type { RequestHeaders } from '../transport/index.js'
import type {
  Signer,
  FeeMode,
  BaseClient,
  ClientPatch,
  ClientContext,
  NetworkConfig,
  ClientDecorator,
  ClientInternals,
  ClientTransports,
  SigningBaseClient,
} from '../types/index.js'

export type CreateBaseClientOptions = {
  /** Defaults to `mainnet`. */
  readonly network?: NetworkConfig
  /** Without one, the client can only read. */
  readonly signer?: Signer
  /** Who pays the fees, unless a call says otherwise. Defaults to `direct`. */
  readonly feeMode?: FeeMode
  /** Defaults to the global `fetch`. */
  readonly fetch?: typeof globalThis.fetch
  /**
   * Sent with every request. A function is called for each one, e.g. to refresh
   * a token. Headers of a single call take precedence.
   */
  readonly headers?: RequestHeaders
  /**
   * Default deadline of each attempt, in milliseconds. Streams have none, and
   * the requests of a transaction have one of 30 seconds without it.
   */
  readonly timeout?: number
  /**
   * Extra attempts of reads after a transient failure, unless a call says
   * otherwise. Defaults to `2`. Broadcasts are never retried.
   */
  readonly retries?: number
  /**
   * Replaces the default transports. `fetch` and `headers` don't apply to them,
   * and `timeout` only to the requests of a transaction.
   */
  readonly transports?: Partial<ClientTransports>
  /**
   * Defaults to one that is shared by every client of the same network and
   * endpoint or, with a custom `transports.grpc`, of the same transport.
   */
  readonly sequenceManager?: SequenceManager
}

export type CreateSigningBaseClientOptions = CreateBaseClientOptions & {
  readonly signer: Signer
}

export type CreateReadOnlyBaseClientOptions = CreateBaseClientOptions & {
  readonly signer?: undefined
}

type BaseClientInternals = ClientInternals & {
  readonly sequenceManager?: SequenceManager
  readonly hasDefaultGrpc: boolean
}

type AnyClient = ClientContext & {
  extend(decorator: ClientDecorator): AnyClient
  withSigner(signer: Signer): AnyClient
}

const createTransports = (
  { endpoints }: NetworkConfig,
  { fetch, headers, timeout, transports: custom = {} }: CreateBaseClientOptions,
): ClientTransports => {
  const created: { -readonly [Name in keyof ClientTransports]?: RpcTransport } =
    {}
  const create = (url: string): RpcTransport =>
    createGrpcTransport(url, { fetch, headers, timeout })

  return {
    get grpc() {
      return (created.grpc ??= custom.grpc ?? create(endpoints.grpc))
    },
    get indexer() {
      return (created.indexer ??= custom.indexer ?? create(endpoints.indexer))
    },
    get web3Gateway() {
      return (created.web3Gateway ??=
        custom.web3Gateway ??
        (endpoints.web3Gateway ? create(endpoints.web3Gateway) : undefined))
    },
  }
}

const assertNoCollision = (client: AnyClient, scopes: object): void => {
  const taken = Reflect.ownKeys(scopes).find((key) =>
    Object.hasOwn(client, key),
  )

  if (taken !== undefined) {
    const path = String(taken)

    throw invalid(path, `The client already has a property named "${path}"`)
  }
}

const attachHiddenInternals = (
  target: AnyClient,
  internals: BaseClientInternals,
): AnyClient =>
  Object.defineProperty(target, CLIENT_INTERNAL, {
    value: internals,
    enumerable: false,
  })

const buildClient = (
  internals: BaseClientInternals,
  scopes: object = {},
): AnyClient => {
  const client: AnyClient = {
    ...scopes,
    extend: (decorator: ClientDecorator) => {
      const { [CLIENT_PATCH]: patch, ...added } = decorator(client)

      assertNoCollision(client, added)

      const base = applyPatch(internals, scopes, patch)

      return buildClient(
        { ...base.internals, decorators: [...internals.decorators, decorator] },
        { ...base.scopes, ...added },
      )
    },
    withSigner: (signer: Signer) => {
      if (!signer) {
        throw invalid('signer', 'A signer is required')
      }

      return replayDecorators(
        { ...internals, signer, txRouter: undefined },
        internals.decorators,
      )
    },
  } as AnyClient

  return attachHiddenInternals(client, internals)
}

const replayDecorators = (
  internals: BaseClientInternals,
  decorators: readonly ClientDecorator[],
): AnyClient =>
  decorators.reduce<AnyClient>(
    (next, decorator) => next.extend(decorator),
    buildClient({ ...internals, decorators: [] }),
  )

const applyPatch = (
  internals: BaseClientInternals,
  scopes: object,
  patch: ClientPatch[typeof CLIENT_PATCH],
): { readonly internals: BaseClientInternals; readonly scopes: object } => {
  if (!patch) {
    return { internals, scopes }
  }

  const patched = { ...internals, ...patch }

  return {
    internals: patched,
    scopes: replayDecorators(patched, internals.decorators),
  }
}

/**
 * Creates a client without any scopes, that can only read until `withSigner`
 * gives it a signer. Attach the scopes you need with `extend`, or pass the client
 * to standalone actions.
 *
 * @example
 * ```ts
 * const client = createBaseClient().extend(bank())
 * const balance = await client.bank.fetchBalance({
 *   address: 'inj1...',
 *   denom: 'inj',
 * })
 * ```
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: testnet }).extend(bank())
 * const signingClient = client.withSigner(signer)
 * ```
 */
export function createBaseClient(
  options?: CreateReadOnlyBaseClientOptions,
): BaseClient
/**
 * Creates a client with a signer and without any scopes. Attach the ones you
 * need with `extend`, or pass the client to standalone actions.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ signer }).extend(bank())
 *
 * await client.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })
 * ```
 */
export function createBaseClient(
  options: CreateSigningBaseClientOptions,
): SigningBaseClient
/**
 * Creates a client without any scopes, for options that may or may not have a
 * signer. Use `isSigningClient` to tell which client it is.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ signer: wallet?.signer })
 *
 * if (isSigningClient(client)) {
 *   await client.extend(bank()).bank.send({
 *     to: 'inj1...',
 *     amount: '1.5',
 *     denom: 'inj',
 *   })
 * }
 * ```
 */
export function createBaseClient(
  options?: CreateBaseClientOptions,
): BaseClient | SigningBaseClient
export function createBaseClient(
  options: CreateBaseClientOptions = {},
): AnyClient {
  const {
    signer,
    retries,
    timeout,
    sequenceManager,
    network = mainnet,
    feeMode = { type: 'direct' },
  } = options

  return buildClient({
    signer,
    network,
    feeMode,
    retries,
    timeout,
    sequenceManager,
    decorators: [],
    hasDefaultGrpc: !options.transports?.grpc,
    transports: createTransports(network, options),
  })
}

/**
 * Tells whether the client has a signer, and with it the write methods.
 *
 * @example
 * ```ts
 * if (isSigningClient(client)) {
 *   await client.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })
 * }
 * ```
 */
export const isSigningClient = <Read extends object, Write extends Read>(
  client: BaseClient<Read, Write> | SigningBaseClient<Read, Write>,
): client is SigningBaseClient<Read, Write> =>
  client[CLIENT_INTERNAL].signer !== undefined
