import { tx, authz, signer } from '../actions/index.js'
import { createBaseClient } from './createBaseClient.js'
import type { BaseClient, SigningBaseClient } from '../types/index.js'
import type {
  CreateBaseClientOptions,
  CreateSigningBaseClientOptions,
  CreateReadOnlyBaseClientOptions,
} from './createBaseClient.js'
import type {
  TxScope,
  AuthzScope,
  SignerScope,
  TxSigningScope,
  AuthzSigningScope,
  SignerSigningScope,
} from '../actions/index.js'

type ClientScopes = TxScope & SignerScope & AuthzScope

type ClientSigningScopes = TxSigningScope &
  SignerSigningScope &
  AuthzSigningScope

/** A client with every scope, that can only read until it has a signer. */
export type Client = BaseClient<ClientScopes, ClientSigningScopes>

/** A client with every scope and a signer. */
export type SigningClient = SigningBaseClient<ClientScopes, ClientSigningScopes>

/**
 * Creates a client with every scope: `tx`, `signer` and `authz`. It can only read
 * until `withSigner` gives it a signer. For the smallest bundle, use
 * `createBaseClient` and attach only the scopes you need.
 *
 * @example
 * ```ts
 * const client = createClient()
 * const { sequence } = await client.tx.fetchAccount({ address: 'inj1...' })
 * ```
 *
 * @example
 * ```ts
 * const client = createClient({ network: testnet })
 * const signingClient = client.withSigner(signer)
 * ```
 */
export function createClient(options?: CreateReadOnlyBaseClientOptions): Client
/**
 * Creates a client with a signer and every scope: `tx`, `signer` and `authz`,
 * with their write methods. For the smallest bundle, use `createBaseClient` and
 * attach only the scopes you need.
 *
 * @example
 * ```ts
 * const client = createClient({ signer })
 *
 * await client.tx.send(msg)
 * ```
 */
export function createClient(
  options: CreateSigningBaseClientOptions,
): SigningClient
/**
 * Creates a client with every scope, for options that may or may not have a
 * signer. Use `isSigningClient` to tell which client it is.
 *
 * @example
 * ```ts
 * const client = createClient({ signer: wallet?.signer })
 *
 * if (isSigningClient(client)) {
 *   await client.tx.send(msg)
 * }
 * ```
 */
export function createClient(
  options?: CreateBaseClientOptions,
): Client | SigningClient
export function createClient(
  options?: CreateBaseClientOptions,
): Client | SigningClient {
  const client: BaseClient = createBaseClient(options)

  return client.extend(tx()).extend(signer()).extend(authz())
}
