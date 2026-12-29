import * as v from 'valibot'
import {
  invalid,
  validateInput,
  createAddressSchema,
} from '../extension/index.js'
import type { NetworkConfig, InjectiveAddress } from '../types/index.js'

/** The part of the global `WebSocket` that the streams use. */
export type RfqWebSocket = {
  binaryType: string
  send(data: ArrayBuffer): void
  close(): void
  addEventListener(
    type: 'open' | 'close' | 'error' | 'message',
    listener: (event: any) => void,
  ): void
}

export type RfqWebSocketConstructor = new (
  url: string,
  protocol: string,
) => RfqWebSocket

export type RfqEndpoints = {
  /** Settles signed requests. */
  readonly gateway: string
  /** Take-profit and stop-loss orders. */
  readonly service: string
  /** The quotes, over a WebSocket. */
  readonly stream: string
}

export type RfqContracts = {
  readonly rfq: string
  /** Where accounts let others sign for them. */
  readonly sigAuth: string
}

export type RfqConfig = {
  /** Per `chainId`. Each one wins over the one that the package knows. */
  readonly endpoints?: Readonly<Record<string, Partial<RfqEndpoints>>>
  /** Per `chainId`. Each one wins over the one that the package knows. */
  readonly contracts?: Readonly<Record<string, Partial<RfqContracts>>>
  /** For runtimes without a global one, such as Node 20. */
  readonly webSocket?: RfqWebSocketConstructor
}

export type RfqConfigOptions = {
  /** For other servers or contracts. Bound methods get it from `rfq(...)`. */
  readonly config?: RfqConfig
}

type KnownContracts = {
  readonly rfq: InjectiveAddress
  readonly sigAuth: InjectiveAddress
}

const CONTRACTS: Readonly<Record<string, KnownContracts>> = {
  'injective-1': {
    rfq: 'inj12stwq95jet57edcu4a65r48r46s9rzrs938n8k',
    sigAuth: 'inj143vxmkxvcn5tlsgxqd27kwm0zrfmkfw43w8p4e',
  },
  'injective-888': {
    rfq: 'inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk',
    sigAuth: 'inj1rektxpyh40cz8qdcgstwgq89lhts6dy849pn6e',
  },
  'injective-777': {
    rfq: 'inj1j30wx6kjfsessdx5mlp32hqwklj48ufvxx6tyc',
    sigAuth: 'inj14224lpaf6t2q3vhp5yndvx5rx2fqfzkn9w6y72',
  },
}

const ENDPOINTS: Readonly<Record<string, RfqEndpoints>> = {
  'injective-1': {
    gateway: 'https://rfq.gateway.grpc-web.injective.network',
    service: 'https://rfq.grpc-web.injective.network',
    stream: 'wss://rfq.ws.injective.network',
  },
  'injective-888': {
    gateway: 'https://testnet.rfq.gateway.injective.network',
    service: 'https://testnet.rfq.injective.network',
    stream: 'wss://testnet.rfq.ws.injective.network',
  },
}

const DEVNET_CHAIN_ID = 'injective-777'

const createUrlSchema = () => v.pipe(v.string(), v.url())

export const createRfqConfigSchema = () =>
  v.object({
    webSocket: v.optional(v.function()),
    endpoints: v.optional(
      v.record(
        v.string(),
        v.object({
          gateway: v.optional(createUrlSchema()),
          service: v.optional(createUrlSchema()),
          stream: v.optional(createUrlSchema()),
        }),
      ),
    ),
    contracts: v.optional(
      v.record(
        v.string(),
        v.object({
          rfq: v.optional(createAddressSchema()),
          sigAuth: v.optional(createAddressSchema()),
        }),
      ),
    ),
  })

export const isRfqContract = (address: string): boolean =>
  Object.values(CONTRACTS).some(({ rfq }) => rfq === address)

export const resolveContract = (
  { chainId }: NetworkConfig,
  name: keyof RfqContracts,
  { config = {} }: RfqConfigOptions = {},
): InjectiveAddress => {
  const { contracts } = validateInput(createRfqConfigSchema(), config)
  const contract = contracts?.[chainId]?.[name] ?? CONTRACTS[chainId]?.[name]

  if (!contract) {
    throw invalid(
      `contracts.${chainId}.${name}`,
      `Pass the "${name}" contract of the chain "${chainId}"`,
    )
  }

  return contract
}

export const resolveEndpoint = (
  { chainId, endpoints: { indexer } }: NetworkConfig,
  name: keyof RfqEndpoints,
  { config = {} }: RfqConfigOptions = {},
): string => {
  const { endpoints } = validateInput(createRfqConfigSchema(), config)
  const endpoint =
    endpoints?.[chainId]?.[name] ??
    ENDPOINTS[chainId]?.[name] ??
    (chainId === DEVNET_CHAIN_ID ? indexer : undefined)

  if (!endpoint) {
    throw invalid(
      `endpoints.${chainId}.${name}`,
      `Pass the "${name}" endpoint of the chain "${chainId}"`,
    )
  }

  return endpoint
}
