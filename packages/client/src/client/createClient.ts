import { createBaseClient } from './createBaseClient.js'
import {
  tx,
  bank,
  spot,
  wasm,
  authz,
  signer,
  staking,
  feegrant,
  portfolio,
  derivatives,
} from '../actions/index.js'
import type { BaseClient, SigningBaseClient } from '../types/index.js'
import type {
  CreateBaseClientOptions,
  CreateSigningBaseClientOptions,
  CreateReadOnlyBaseClientOptions,
} from './createBaseClient.js'
import type {
  TxScope,
  BankScope,
  SpotScope,
  WasmScope,
  AuthzScope,
  SignerScope,
  StakingScope,
  FeegrantScope,
  TxSigningScope,
  PortfolioScope,
  BankSigningScope,
  SpotSigningScope,
  WasmSigningScope,
  DerivativesScope,
  AuthzSigningScope,
  SignerSigningScope,
  StakingSigningScope,
  FeegrantSigningScope,
  PortfolioSigningScope,
  DerivativesSigningScope,
} from '../actions/index.js'

type ClientScopes = BankScope &
  StakingScope &
  AuthzScope &
  FeegrantScope &
  WasmScope &
  TxScope &
  SignerScope &
  SpotScope &
  DerivativesScope &
  PortfolioScope

type ClientSigningScopes = BankSigningScope &
  StakingSigningScope &
  AuthzSigningScope &
  FeegrantSigningScope &
  WasmSigningScope &
  TxSigningScope &
  SignerSigningScope &
  SpotSigningScope &
  DerivativesSigningScope &
  PortfolioSigningScope

/** A client with every scope, that can only read until it has a signer. */
export type Client = BaseClient<ClientScopes, ClientSigningScopes>

/** A client with every scope and a signer. */
export type SigningClient = SigningBaseClient<ClientScopes, ClientSigningScopes>

/**
 * Creates a client with every scope: `bank`, `staking`, `authz`, `feegrant`,
 * `wasm`, `tx`, `signer`, `spot`, `derivatives` and `portfolio`. It can only read
 * until `withSigner` gives it a signer. For the smallest bundle, use
 * `createBaseClient` and attach only the scopes you need.
 *
 * @example
 * ```ts
 * const client = createClient()
 * const markets = await client.spot.fetchMarkets()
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
 * Creates a client with a signer and every scope: `bank`, `staking`, `authz`,
 * `feegrant`, `wasm`, `tx`, `signer`, `spot`, `derivatives` and `portfolio`, with
 * their write methods. For the smallest bundle, use `createBaseClient` and attach
 * only the scopes you need.
 *
 * @example
 * ```ts
 * const client = createClient({ signer })
 *
 * await client.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })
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
 *   await client.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })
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

  return client
    .extend(bank())
    .extend(staking())
    .extend(authz())
    .extend(feegrant())
    .extend(wasm())
    .extend(tx())
    .extend(signer())
    .extend(spot())
    .extend(derivatives())
    .extend(portfolio())
}
