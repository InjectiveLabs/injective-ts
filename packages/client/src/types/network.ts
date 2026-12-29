export type NetworkEndpoints = {
  /** Chain gRPC-web. */
  readonly grpc: string
  /** Indexer gRPC-web. */
  readonly indexer: string
  /** Fee delegation and fee grant provisioning. */
  readonly web3Gateway?: string
  /** Chain gRPC-web that transactions are sent to. Defaults to `grpc`. */
  readonly broadcast?: string
  readonly rest?: string
  readonly ws?: string
}

export type NetworkConfig = {
  readonly name: string
  /** Cosmos chain id, e.g. `injective-1`. */
  readonly chainId: string
  /** Ethereum chain id used by EIP-712 wallets connected to Ethereum. */
  readonly ethereumChainId: number
  /** Injective EVM chain id. */
  readonly evmChainId: number
  readonly endpoints: NetworkEndpoints
}

/** `null` removes an optional endpoint. */
export type NetworkEndpointOverrides = {
  readonly grpc?: string
  readonly indexer?: string
  readonly web3Gateway?: string | null
  readonly broadcast?: string | null
  readonly rest?: string | null
  readonly ws?: string | null
}

export type NetworkOverrides = Partial<Omit<NetworkConfig, 'endpoints'>> & {
  readonly endpoints?: NetworkEndpointOverrides
}

export const mainnet: NetworkConfig = {
  name: 'mainnet',
  chainId: 'injective-1',
  ethereumChainId: 1,
  evmChainId: 1776,
  endpoints: {
    grpc: 'https://sentry.chain.grpc-web.injective.network',
    indexer: 'https://sentry.exchange.grpc-web.injective.network',
    web3Gateway: 'https://sentry.exchange.grpc-web.injective.network',
    rest: 'https://sentry.lcd.injective.network',
    ws: 'https://sentry.tm.injective.network',
  },
}

export const testnet: NetworkConfig = {
  name: 'testnet',
  chainId: 'injective-888',
  ethereumChainId: 11155111,
  evmChainId: 1439,
  endpoints: {
    grpc: 'https://testnet.sentry.chain.grpc-web.injective.network',
    indexer: 'https://testnet.sentry.exchange.grpc-web.injective.network',
    web3Gateway: 'https://testnet.sentry.exchange.grpc-web.injective.network',
    rest: 'https://testnet.sentry.lcd.injective.network',
    ws: 'https://testnet.sentry.tm.injective.network',
  },
}

export const devnet: NetworkConfig = {
  name: 'devnet',
  chainId: 'injective-777',
  ethereumChainId: 11155111,
  evmChainId: 1439,
  endpoints: {
    grpc: 'https://devnet.grpc.injective.dev',
    indexer: 'https://devnet.api.injective.dev',
    web3Gateway: 'https://devnet.api.injective.dev',
    rest: 'https://devnet.lcd.injective.dev',
    ws: 'https://devnet.tm.injective.dev',
  },
}

type Overrides<T> = { readonly [Key in keyof T]?: T[Key] | null }

const mergeOverrides = <T extends object>(
  base: T,
  overrides: Overrides<T>,
): T => {
  const defined = Object.entries(overrides).filter(
    ([, value]) => value !== undefined,
  )
  const merged = Object.entries({ ...base, ...Object.fromEntries(defined) })

  return Object.fromEntries(merged.filter(([, value]) => value !== null)) as T
}

/**
 * Derives a network from another one, e.g. to use a private node. Fields that
 * are omitted or `undefined` keep the value of `base`. An optional endpoint that
 * is `null` is removed, so that nothing is sent to the one of `base`.
 *
 * @example
 * ```ts
 * const network = forkNetwork(mainnet, {
 *   endpoints: { grpc: 'https://my-node.example.com', web3Gateway: null },
 * })
 * ```
 */
export const forkNetwork = (
  base: NetworkConfig,
  { endpoints = {}, ...overrides }: NetworkOverrides,
): NetworkConfig => ({
  ...mergeOverrides<Omit<NetworkConfig, 'endpoints'>>(base, overrides),
  endpoints: mergeOverrides(base.endpoints, endpoints),
})
