import * as v from 'valibot'
import { buildClient } from './buildClient.js'
import { validateInput } from '../errors/index.js'
import { mainnet, CLIENT_INTERNAL } from '../types/index.js'
import { createTransports, createUrlTransports } from './transports.js'
import type { AnyClient } from './buildClient.js'
import type { SequenceManager } from '../tx/sequence.js'
import type { RequestHeaders } from '../transport/index.js'
import type {
  Signer,
  FeeMode,
  BaseClient,
  OnTxRecovery,
  NetworkConfig,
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
   * Default deadline of each attempt, in milliseconds. Without it, the requests
   * of a transaction have one of 30 seconds.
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
  /**
   * Called when the client recovers a transaction on its own: right before it
   * signs again after a sequence mismatch, or sends with `feeDelegation` because
   * of `fallbackToDelegation`. For logs and metrics: it can't change what
   * happens, and what it throws is ignored.
   *
   * @example
   * ```ts
   * const client = createBaseClient({
   *   onTxRecovery: ({ type, error }) => logger.warn(type, error),
   * })
   * ```
   */
  readonly onTxRecovery?: OnTxRecovery
}

export type CreateSigningBaseClientOptions = CreateBaseClientOptions & {
  readonly signer: Signer
}

export type CreateReadOnlyBaseClientOptions = CreateBaseClientOptions & {
  readonly signer?: undefined
}

const createOptionsSchema = () =>
  v.object({ onTxRecovery: v.optional(v.function()) })

/**
 * Creates a client without any scopes, that can only read until `withSigner`
 * gives it a signer. Attach the scopes you need with `extend`, or pass the client
 * to standalone actions.
 *
 * @example
 * ```ts
 * const client = createBaseClient().extend(tx())
 * const { sequence } = await client.tx.fetchAccount({ address: 'inj1...' })
 * ```
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: testnet }).extend(tx())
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
 * const client = createBaseClient({ signer }).extend(tx())
 *
 * await client.tx.send(msg)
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
 *   await client.extend(tx()).tx.send(msg)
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
    onTxRecovery,
    sequenceManager,
    network = mainnet,
    feeMode = { type: 'direct' },
  } = options

  validateInput(createOptionsSchema(), { onTxRecovery })

  return buildClient({
    signer,
    network,
    feeMode,
    retries,
    timeout,
    onTxRecovery,
    sequenceManager,
    extensions: [],
    hasDefaultGrpc: !options.transports?.grpc,
    hasDefaultGateway: !options.transports?.web3Gateway,
    transports: createTransports(network, options),
    connectTo: createUrlTransports(options),
  })
}

/**
 * Tells whether the client has a signer, and with it the write methods.
 *
 * @example
 * ```ts
 * if (isSigningClient(client)) {
 *   await client.tx.send(msg)
 * }
 * ```
 */
export const isSigningClient = <Read extends object, Write extends object>(
  client: BaseClient<Read, Write> | SigningBaseClient<Read, Write>,
): client is SigningBaseClient<Read, Write> =>
  client[CLIENT_INTERNAL].signer !== undefined
