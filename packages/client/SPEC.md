# `@injectivelabs/client` — Architecture & Design Specification

This specification records the agreed design for `@injectivelabs/client`, a modern, tree-shakeable, ESM-only TypeScript SDK for Injective.

For day-to-day coding and API guardrails when working in this package, see `packages/client/AGENTS.md`.

All slices are implemented. Section 13 has their exit criteria, and the facts that are still to be checked.

---

## 1. Goals, Non-Goals & Lifecycle

### Goals

- **High-level by default, low-level when needed:** Easy to build with out of the box (human-readable amounts, automatic market/tick scaling, default subaccounts, confirmed txs) while giving bots and power users direct access to raw units, CheckTx-fast broadcasts, atomic multi-message batching, and standalone tree-shakeable actions.
- **Composable `client.scope.method` API:** Scoped namespaces with immutable `.extend(...)` composition and compile-time read/write safety.
- **Loosely coupled signers:** First-class support for EVM (`viem`/wagmi), Cosmos (`OfflineSigner`), local private keys, and custom/MPC/HSM signers with zero runtime peer dependencies.
- **Full Injective broadcast & 1CT story:** Native support for `direct`, `feeGrant`, `feeDelegation`, and `feePayer` broadcasting, built-in sequence management, and a reusable `@injectivelabs/client/autosign` extension.
- **A complete wallet and transaction layer for apps:** Everything an app such as `true-current` signs, builds and broadcasts goes through this package, so that it can drop `MsgBroadcaster`, the `Msg*` classes and `PrivateKey` of `sdk-ts` (with slices 5 and 6), then `@injectivelabs/wallet-*` (slice 7).
- **Open to extensions:** Anyone can add a namespace to the client with the same public toolkit that the built-in scopes use.
- **Coexistence → retirement path:** Live cleanly in `packages/client` alongside existing workspace packages without modifying them, with zero runtime dependency on `sdk-ts` or `wallet-*` so legacy packages can be retired over time.

### Non-Goals (v1)

- No CommonJS output (ESM-only).
- No Node.js polyfills in core (runtime-neutral Fetch + Web Crypto targeting modern browsers, Node 20+, Bun, Deno, and Cloudflare Workers).
- No iEVM JSON-RPC wrapper (use `viem` directly against Injective EVM chain IDs `1776` / `1439`).
- No high-level ethers v5/v6 `signTypedData` wrapper in v1 (ethers rejects Injective's non-standard EIP-712 domains; raw EIP-1193 / digest adapters can be added as a separate subpath later).
- No hardcoded OFAC/compliance checks in core broadcast paths.
- No wallet connection layer: no discovery, connect modal, account store or reconnect. The caller picks the library (wagmi, a Cosmos kit, its own code) and passes a signer. `./wagmi` only has connectors for wallets that wagmi lacks.
- No `injective.exchange.v1beta1` messages. Trading encodes `v2` only, so autosign grants for `v1beta1` types don't cover it and those users approve new grants once.
- No public hooks into the transaction pipeline. Only `autosign` routes transactions. Checks, analytics and notifications wrap the calls, or use `onStatus`.
- No automatic switching between fee modes other than `fallbackToDelegation`, between RFQ modes, or from RFQ to the orderbook. Errors tell whether trying something else is safe, and the app decides.
- No sequence coordination between browser tabs. A clash costs one resync, and a wallet may prompt twice.
- Specialized product modules (Mito, OLP, Governance, Auction, Insurance, Peggy/Bridge) are deferred to follow-on extensions/packages.

---

## 2. Package Topology, Build & Dependencies

### Single Package with Strict Internal Layers

Start as one ESM-only workspace package (`packages/client`, name `@injectivelabs/client`), structured internally so side packages can be extracted cleanly if a second package later needs them:

```text
packages/client/
├── AGENTS.md
├── SPEC.md
├── package.json            # "type": "module", "sideEffects": false, "private": true (until v1)
├── tsdown.config.ts        # Dedicated ESM-only build (platform: 'neutral', onlyBundle: [])
├── tsconfig.json
├── tsconfig.test.json      # Also type-checks the specs
└── src/
    ├── types/              # Shared domain primitives, branded IDs, NetworkConfig, Paginated, Subscription
    ├── errors/             # InjectiveClientError hierarchy + makeErrorGuard
    ├── encoding/           # Addresses, subaccounts, decimals, tick sizes, transaction encoders (Direct, EIP-712, Amino)
    ├── transport/          # Shared Fetch-based RpcTransport, read retries, streaming reconnect/heartbeat
    ├── signers/            # Tagged Signer union + subpath adapters (viem, cosmos, local, legacy-wallet)
    ├── tx/                 # Unified tx pipeline, fee modes, SequenceManager, gas estimation
    ├── actions/            # Standalone tree-shakeable functions + Valibot schemas + scopes
    │   └── trading/        # Internal: what spot, derivatives and portfolio share (indexer calls, market cache, orderbook sync)
    ├── autosign/           # Composable autosign extension (HKDF key derivation, vaults, grants, MsgExec)
    ├── extension/          # Public toolkit: defineExtension, encodeProtoMsg, validateInput
    ├── rfq/                # RFQ trading and TP/SL extension
    ├── referral/           # Referral extension
    ├── accounts/           # viem accounts for Ledger, Trezor and Privy
    ├── wagmi/              # wagmi connectors for those accounts
    ├── client/             # createBaseClient, createClient, immutable .extend(), withSigner()
    └── index.ts
```

Dependency flow is strictly one-way: `types` + `errors` → `encoding` + `transport` → `signers` + `tx` → `extension` → `actions` → `autosign` → `rfq` + `referral` → `client`. `accounts` → `wagmi` stand on their own next to it, and only share `errors` and `encoding`.

### Subpath Exports Map

All exports provide `import` and `types` conditions only:

| Subpath             | Contents                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                 | `createClient`, `createBaseClient`, `mainnet`, `testnet`, `devnet`, `forkNetwork`, core types & errors                                                                                        |
| `./actions`         | The scopes to `.extend(...)` with (`bank`, `staking`, `authz`, `feegrant`, `wasm`, `tx`, `signer`, `spot`, `derivatives`, `portfolio`)                                                        |
| `./actions/<scope>` | Standalone tree-shakeable action functions + the scope `<scope>`                                                                                                                              |
| `./viem`            | `fromViem(walletClientOrAccount)` (works directly with wagmi `getWalletClient` / `useWalletClient`)                                                                                           |
| `./cosmos`          | `fromOfflineSigner(signer)` (Keplr, Leap, CosmJS `OfflineDirectSigner` / `OfflineAminoSigner`)                                                                                                |
| `./local`           | `fromPrivateKey(hexOrBytes)` (supports both `cosmos-direct` and `eip712` / `digest`)                                                                                                          |
| `./legacy-wallet`   | `fromWalletStrategy(strategy, { type?, address?, eip712Version?, ethereumChainId? })` (migration bridge for existing `@injectivelabs/wallet-*` apps; removed before v1, once no app needs it) |
| `./actions/signer`  | `signMessage`, `signTypedData`, `getAddress` + the `signer` scope                                                                                                                             |
| `./extension`       | `defineExtension`, `encodeProtoMsg`, `validateInput`, `invalid`, `createAddressSchema` and the context types                                                                                  |
| `./rfq`             | `rfq(...)` extension, `rfqSessionGrants`, `parseRfqFills`, `isDefinitelyNotExecuted`                                                                                                          |
| `./referral`        | `referral(...)` extension                                                                                                                                                                     |
| `./accounts`        | `ledgerToAccount`, `trezorToAccount`, `privyToAccount`, account readers and derivation paths                                                                                                  |
| `./wagmi`           | `ledger`, `trezor`, `privy`, `localAccountConnector`, `createAccountProvider`                                                                                                                 |
| `./autosign`        | `autosign(...)` extension, `deriveAutosignKey`, `memoryVault`, `indexedDbVault`, `diffGrants`, `prepareRevokes`                                                                               |
| `./encoding`        | `inj1` / `0x` address conversion, subaccount ids, Direct / EIP-712 / Amino encoders, decimal & tick-scaling utilities                                                                         |

### Runtime Dependencies

Keep runtime dependencies lean and exact-aligned with the monorepo:

- `@protobuf-ts/runtime` & `@protobuf-ts/grpcweb-transport`
- Exact-pinned `@injectivelabs/*-proto-ts-v2` packages actually consumed by v1 (`@injectivelabs/core-proto-ts-v2`, `@injectivelabs/indexer-proto-ts-v2` — exact versions matching `sdk-ts` to prevent duplicate proto copies)
- `valibot` (tree-shakeable runtime input validation)
- `@noble/curves`, `@noble/hashes`, `@scure/base` (secp256k1, keccak256, SHA-256/HKDF, bech32)

Zero runtime dependency on `sdk-ts`, `wallet-*`, `exceptions`, `utils`, `networks`, `axios`, `rxjs`, `cosmjs`, `viem`, `ethers`, or `bignumber.js`.

**Optional peers:** `viem` (`^2`), imported at runtime by `./accounts` and `./wagmi` only, and `@wagmi/core` (`^3`), imported by `./wagmi` for types only. Both are marked optional in `peerDependenciesMeta`. Every other entry, `./viem` included, stays structural. Vendor libraries (Ledger, Trezor, Privy) are neither dependencies nor peers: the app installs them and passes instances in, which are typed structurally.

### Build & Bundle Budgets

- Dedicated `packages/client/tsdown.config.ts`: `format: ['esm']`, `platform: 'neutral'`, `dts: true`, `sourcemap: true`, `onlyBundle: []` (fails if any undeclared dependency would be bundled).
- CI esbuild bundle-size checks (minified + gzipped, browser ESM) against the official generated protos (no hand-written proto rewrites; budgets will tighten once `protoV2` emits `/*#__PURE__*/`). The fee delegation client is optional and reported separately:
  - `createBaseClient` + single query (`fetchBalance`): **≤ 35 KB gzip**
  - `createBaseClient` + single write (`bank.send`) + `fromViem`: **≤ 85 KB gzip**
  - Full `createClient`: **≤ 195 KB gzip**
- The extensions stay out of `createClient`, so slices 5–7 must fit in these budgets. `./rfq`, `./referral`, `./accounts` and `./wagmi` each get a case of their own in the size check, with a budget of 10% above their first measured size.
- `protoV2` codegen stays untouched initially; a `/*#__PURE__*/` post-processing pass on `new X$Type()` singletons will let us tighten budgets later without hand-written proto rewrites.

---

## 3. Client & Composition Model

### `createBaseClient` vs `createClient`

```ts
// Bare client — zero scopes attached (maximum tree-shaking)
const base = createBaseClient({
  network: mainnet,
  signer: fromViem(walletClient), // optional; omitted => read-only client
  feeMode: { type: 'direct' },    // default broadcast/fee strategy
  fetch: customFetch,             // optional
  headers: { ... },               // optional static/dynamic headers
})

// Selective composition
const minimal = base.extend(bank()).extend(tx())
await minimal.bank.send({ to: 'inj1...', amount: '1.5', denom: 'inj' })

// Batteries-included convenience factory (pre-extended with all v1 scopes)
const client = createClient({ network: mainnet })
```

### Immutable `.extend()` & `withSigner()` Replay

- `.extend(extension)` returns a **new shallow-copied client** without mutating the original.
- Accidental property/namespace collisions throw synchronously at extend time. There is no override, and an extension can't add methods to the namespace of another.
- Internal handles (transports, sequence manager, extension registry, internal caches) live behind private symbols or module-scoped `WeakMap`s so they can never collide with scope names. `client.network` is public.
- Every registered extension is recorded on the client. Calling `client.withSigner(signer)` returns a new signing client with **all previously registered extensions replayed** in order against the upgraded client.
- Extensions declare distinct read-only and signing method sets: write methods are omitted from the type of a read-only client, so calling `readOnlyClient.bank.send(...)` is a compile-time error.

### Extensions (`@injectivelabs/client/extension`)

`defineExtension` is the only way to extend a client, for third parties and for the built-in scopes.

```ts
import { send } from '@injectivelabs/client/actions/tx'
import { defineExtension, encodeProtoMsg } from '@injectivelabs/client/extension'

export const tokenFactory = () =>
  defineExtension({
    name: 'tokenFactory', // client.tokenFactory
    state: () => new Map<string, string[]>(),
    read: (context) => ({
      fetchDenoms: async (creator: string, options?: RequestOptions) => {
        const { denoms } = await context.query(QueryClient, (service, call) => service.denomsFromCreator({ creator }, call), options)

        return denoms
      },
    }),
    write: (context) => ({
      mint: async ({ denom, amount }: MintRequest, options?: IncludedTxOptions) =>
        send(
          context,
          encodeProtoMsg({
            type: MsgMint,
            aminoType: 'injective/tokenfactory/mint',
            message: {
              amount: { denom, amount },
              sender: await context.getAddress(),
            },
          }),
          options,
        ),
    }),
  })

const client = createClient({ signer }).extend(tokenFactory())
```

```ts
export type ExtensionContext<State = undefined> = ClientContext & {
  readonly network: NetworkConfig
  readonly state: State
  /** A unary read with the retries, deadline and errors of the client. */
  query<Service, Result extends object>(service: new (transport: RpcTransport) => Service, call: (service: Service, options: RpcOptions) => UnaryCall<object, Result>, options?: QueryOptions): Promise<Result>
}

export type SigningExtensionContext<State = undefined> = ExtensionContext<State> &
  SigningClientContext & {
    readonly signer: Signer
    /** The primary wallet, also while autosign is active. */
    getAddress(options?: Pick<RequestOptions, 'signal'>): Promise<InjectiveAddress>
  }

export type QueryEndpoint = 'chain' | 'indexer' | { readonly url: string }

export type QueryOptions = RequestOptions & {
  /** Defaults to `chain`. */
  readonly endpoint?: QueryEndpoint
}

export type ExtensionDefinition<Name extends string, State, Read extends object, Write extends object> = {
  readonly name: Name
  readonly state?: (context: { readonly network: NetworkConfig }) => State
  readonly read?: (context: ExtensionContext<State>) => Read
  readonly write?: (context: SigningExtensionContext<State>) => Write
}
```

- **One extension owns one namespace.** `client[name]` has the methods of `read` and, with a signer, also those of `write`, which win over reads of the same name.
- **The context is a client context**, so every standalone action accepts it: `send(context, msgs)`, `execute(context, …)`, `fetchBalance(context, …)`.
- **`state` is created once** when the extension is first attached, and shared with every client made from that one, including through `withSigner`. `read` and `write` can run several times, so they must not have side effects or hold state of their own. State of an account must be keyed by its address.
- **A custom `url` never receives the `headers` of the client**, which may hold credentials. It uses the client's `fetch`, retries and deadline, and the headers of the call.
- **`encodeProtoMsg`** builds an `EncodedMsg` from a generated `protobuf-ts` message type. EIP-712 V2 comes from its proto JSON (`useProtoFieldName`, `emitDefaultValues`), Amino from `aminoType`, and both can be replaced (`toProtoJson`, `toAmino`) for messages with `Any`, decimals, durations or timestamps. Empty `bytes` are `null`, as the chain writes them. Bytes that the chain writes as the JSON of a contract, such as the `msg` of `MsgExecuteContract`, can't be told from the type and need both overrides. The CosmWasm messages with a `msg` are refused with a `ValidationError` without them. V1 is refused unless the caller passes `eip712V1FieldTypes`.
- **A write takes `IncludedTxOptions`** (root), waits for inclusion and resolves with a `TxReceipt`. A write that also offers `confirm: 'broadcast'` is generic over `StrictTxOptions<Options>` (root) instead, whose TSDoc has the example.
- **`TxResult<Options>`** (root) is `BroadcastHandle` with `confirm: 'broadcast'`, `TxReceipt` without, and either for options that are not known. `send`, `execute`, `instantiate` and `migrate` return it for generic options, so a write that forwards them keeps the precision of the built-in scopes.
- **A message without the encoding that the signer needs** is rejected with a `ValidationError` before any request, and the error of a `MsgExec` names the inner message.
- **`validateInput(schema, input)`** accepts any synchronous [Standard Schema](https://standardschema.dev) (Valibot, Zod, …) and throws the same `ValidationError` as the built-in actions, which use it too.
- **Exported from the root for error unions:** `TxWriteError`, next to `makeErrorGuard`.
- **The transaction router stays private.** `autosign` attaches it through an internal symbol. A second router throws at extend time, because scopes attached before and after it would route differently.
- **Proof that the API is enough:** every scope and extension is attached with `defineExtension`, and `scripts/dist-consumer` runs one that only uses public imports against `dist`. `referral` is built the same way. The standalone actions behind the v1 scopes use internals, as do `autosign` (router) and `rfq` (WebSocket stream, off-chain signatures, and prepared transactions).
- **Not in the toolkit yet:** building a `Paginated` or a `Subscription`. Third parties return their own async iterables until someone needs it.

### Standalone Actions & Scopes

Every operation is implemented once as a standalone tree-shakeable function taking a minimal structural context:

```ts
// Standalone (smallest bundle)
import { fetchBalance } from '@injectivelabs/client/actions/bank'
const balance = await fetchBalance(base, { address: 'inj1...', denom: 'inj' }, { signal })

// Scoped (ergonomic)
const balance = await client.bank.fetchBalance({ address: 'inj1...', denom: 'inj' }, { signal })
```

### `prepare*` & Atomic Multi-Message Batching

Requests describe the intent. `denom` is always explicit, the sender is the signer (only `prepare*` accepts `from`), and `multiSend` derives what the sender pays from its outputs:

```ts
await client.bank.multiSend({
  outputs: [
    { to: 'inj1...', coins: [{ denom: 'inj', amount: '1' }] },
    { to: 'inj1...', coins: [{ denom: 'inj', amount: '2.5' }] },
  ],
})
```

Injective/Cosmos natively batches multiple messages into one atomic transaction. Every write action has a `prepare*` twin returning plain `EncodedMsg` (or `EncodedMsg[]`) rather than an async-generator workflow:

```ts
const msg1 = await client.bank.prepareSend({ to: 'inj1...', amount: '10', denom: 'inj' })
const msg2 = await client.staking.prepareDelegate({ validator: 'injvaloper1...', amount: '5' })

const estimate = await client.tx.simulate([msg1, msg2])
const receipt = await client.tx.send([msg1, msg2], {
  onStatus: (event) => console.log(event.stage), // 'signing' | 'broadcast' | 'included'
})
```

Multi-transaction flows (such as autosign onboarding) expose discrete composable steps (`autosign.deriveKey()`, `autosign.grant()`) alongside a convenience method (`autosign.setup()`).

---

## 4. Scopes, Naming & High-Level Ergonomics

### v1 Default Scopes

| Scope         | Category                 | Responsibility                                                                                                                                                                                                        |
| ------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bank`        | Chain                    | Balances, supply, denom metadata, transfers (`send`, `multiSend`)                                                                                                                                                     |
| `staking`     | Chain                    | Validators, delegations, rewards/unbonding, `delegate`, `undelegate`, `redelegate`                                                                                                                                    |
| `authz`       | Chain                    | Grants inspection (`listGranterGrants`, `listGranteeGrants`), `grant`, `revoke`, `exec`                                                                                                                               |
| `feegrant`    | Chain                    | Fee allowances (`fetchAllowance`, `listAllowances`), `grant`, `revoke`                                                                                                                                                |
| `wasm`        | Chain                    | Smart contract queries, contract info, `execute`, `instantiate`, `migrate`                                                                                                                                            |
| `tx`          | Chain                    | `simulate`, `send`, `broadcastRaw`, `fetchTx`, `waitForTx`, `fetchAccount`                                                                                                                                            |
| `spot`        | Workflow                 | Spot markets, orderbooks, trades, subaccount orders, `placeLimitOrder`, `placeMarketOrder`, `cancelOrder`, `batchUpdateOrders`, `subscribeOrderbook`, `subscribeTrades`                                               |
| `derivatives` | Workflow                 | Perpetual & expiry markets, orderbooks, positions, funding, `placeLimitOrder`, `placeMarketOrder`, `cancelOrder`, `increaseMargin`, `decreaseMargin`, `batchUpdateOrders`, `subscribeOrderbook`, `subscribePositions` |
| `portfolio`   | Workflow                 | Unified account balances, subaccounts and their balances, positions, `deposit`, `withdraw`, `transferBetweenSubaccounts`, `transferToSubaccount`, `subscribePortfolio`                                                |
| `signer`      | Signer                   | `getAddress`, `signMessage`, `signTypedData` for what is not a transaction                                                                                                                                            |
| `autosign`    | Extension (`./autosign`) | Session key derivation, encrypted vault, grant planning/setup/renewal/revocation, transparent `MsgExec` routing                                                                                                       |
| `rfq`         | Extension (`./rfq`)      | RFQ trades, quote streams, TP/SL, setup of the RFQ contract                                                                                                                                                           |
| `referral`    | Extension (`./referral`) | Referral codes                                                                                                                                                                                                        |

### Verb Naming Rules

- **`list*`** — Returns `Paginated<T>` (`AsyncIterable<Page<T>>` with `.firstPage()` and `.from(cursor)`). Opaque cursors wrap Cosmos pagination keys or indexer cursors and never leak raw `{ pagination: { nextKey } }` envelopes.
- **`fetch*`** — Returns a direct item or bounded direct collection (no pagination abstraction), such as `fetchMarkets`, `fetchSubaccounts` and `fetchSubaccountBalances`, whose endpoints return everything at once.
- **`subscribe*`** — Returns `Subscription<T>` (`AsyncIterable<T>` with `.close()`).
- **Writes** — Intent verbs (`send`, `placeLimitOrder`, `cancelOrder`, `delegate`, `grant`, `revoke`, `execute`).
- **`prepare*`** — Builds plain `EncodedMsg` / `EncodedMsg[]` without signing or broadcasting.

### Units, Precision & Internal Metadata Cache

- **Numeric types:** `string` for human-readable decimal amounts/prices/quantities; `bigint` for integers (account numbers, sequences, gas limits, block heights, raw chain base units). Never JS `number` for token amounts or sequences.
- **Human-readable defaults:** Trading and bank actions accept human-readable decimal strings (e.g. `price: '25.5'`, `quantity: '10'`) and default `subaccountId` to the signer's subaccount index `0`.
- **Internal metadata cache:** Market and token metadata required for decimal/tick scaling is cached strictly internally in a module-scoped `WeakMap` keyed by client — **no public cache or TTL configuration options** are exposed on the client. If an order submission encounters a tick-size or precision mismatch, the action refreshes market metadata once and retries the local build path. After the broadcast it only drops the metadata, and never sends again.
- **Unknown markets:** Lists and streams leave out the items of markets that the server no longer describes; an order for one is rejected with a `ValidationError`.
- **Zero-RPC bot bypass:** Orders may carry an explicit `market` (`{ minPriceTickSize, minQuantityTickSize }`) or `skipRounding: true` (send the human-readable price and quantity as they are) to skip metadata lookups entirely. `raw: true` is for coins only, where the amount is in base units already.
- **Tick rounding:** Quantities and buy prices round down to the tick size, sell prices round up, so an order never goes past the limit of its caller. `strictTick: true` rejects instead of rounding.
- **Validation:** Validate user inputs at public action boundaries with `valibot` (`validateInput`). Responses are transformed into clean domain objects without heavy runtime response validation.

---

## 5. Networking, Transports & Streaming

### `NetworkConfig`

Plain data objects (no class/enum lock-in) separating all three Injective chain identifiers explicitly:

```ts
export type NetworkConfig = {
  readonly name: string
  readonly chainId: string // e.g. 'injective-1'
  readonly ethereumChainId: number // legacy EIP-712 chain ID: 1 (mainnet) / 11155111 (testnet)
  readonly evmChainId: number // Injective EVM chain ID: 1776 (mainnet) / 1439 (testnet)
  readonly endpoints: {
    readonly grpc: string // chain gRPC-web
    readonly indexer: string // indexer gRPC-web
    readonly web3Gateway?: string // fee delegation & prepareTxPrerequisites
    readonly broadcast?: string // where transactions are sent, defaults to grpc
    readonly rest?: string // not used yet
    readonly ws?: string // not used yet
  }
}
```

Presets `mainnet`, `testnet`, and `devnet` ship out of the box, paired with `forkNetwork(base, overrides)` for custom RPCs, private nodes, or localnets. An optional endpoint that is `null` in the overrides is removed instead of inherited.

- `endpoints.broadcast` and `transports.broadcast` are used by `BroadcastTx` only. Simulation, accounts, blocks and inclusion are read from `grpc`, and fee delegation broadcasts through the gateway. It does not change which clients share a `SequenceManager`.
- Endpoints and contracts of an extension belong to the extension, keyed by `chainId` with overrides in its options, and never to `NetworkConfig`.

### Shared gRPC-Web Transport

- One shared `@protobuf-ts/grpcweb-transport` `RpcTransport` instance per endpoint per client, backed by standard `fetch` (injectable via client options).
- Per-call `RequestOptions`: `{ signal?: AbortSignal; timeout?: number; retries?: number; headers?: Record<string, string> }`.
- Retries apply to **reads only** (default 2 retries with exponential backoff + jitter on transient network/UNAVAILABLE/DEADLINE_EXCEEDED/429 errors). Writes/broadcasts always execute with `retries: 0`.

### Unified Streaming (`Subscription<T>`)

- All `subscribe*` actions return:

```ts
export type Subscription<T> = AsyncIterable<T> & {
  close(): Promise<void>
}
```

- Built-in reconnect with jittered backoff, heartbeat/liveness detection, abort-signal support, and properly forwarded `meta` headers (avoiding legacy `StreamV2` metadata bugs). Orderbooks buffer only the latest book by default. Built on gRPC-web server streaming. The bidirectional stream of `./rfq` uses a WebSocket (section 9).

---

## 6. Signer Architecture

### Discriminated Structural `Signer` Union

Zero runtime peer dependencies on any wallet library. Every signer carries an explicit `type` tag:

```ts
export type CosmosDirectSigner = {
  readonly type: 'cosmos-direct'
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signDirect(address: string, signDoc: SignDocBytes): Promise<DirectSignResult>
}

export type CosmosAminoSigner = {
  readonly type: 'cosmos-amino'
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signAmino(address: string, signDoc: StdSignDoc): Promise<AminoSignResult>
}

export type Eip712Signer = {
  readonly type: 'eip712'
  readonly eip712Version?: 'v2' | 'v1' // default: 'v2'
  getAddress(): Promise<`0x${string}`>
  getPubKey?(): Promise<Uint8Array>
  getChainId?(): Promise<number>
  /** Such as a key held by the app: the client then uses `evmChainId` without asking for the chain. */
  readonly signsForAnyChain?: boolean
  signTypedData(payload: TypedData): Promise<`0x${string}`>
  signMessage?(message: string | Uint8Array): Promise<`0x${string}`> // EIP-191
}

export type DigestSigner = {
  readonly type: 'digest'
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signDigest(digest: Uint8Array): Promise<Uint8Array>
}

export type Signer = CosmosDirectSigner | CosmosAminoSigner | Eip712Signer | DigestSigner
```

Both Cosmos signers may also have `signArbitrary(chainId, address, data)` (ADR-36, base64). `TypedData` is `InjectiveTypedData` widened to any EIP-712 domain and message.

### Subpath Adapters & Injective EIP-712 Handling

- **`@injectivelabs/client/viem` (`fromViem`):** Structurally accepts a viem `WalletClient` or `LocalAccount` (works seamlessly with wagmi's `getWalletClient()` / `useWalletClient()`). Resolves the active address from `walletClient.account` first, falling back to `getAddresses()`. Translates wallet rejections into `UserRejectedError`.
- **`@injectivelabs/client/cosmos` (`fromOfflineSigner`):** Structurally accepts CosmJS / Keplr / Leap `OfflineDirectSigner` or `OfflineAminoSigner`.
- **`@injectivelabs/client/local` (`fromPrivateKey`):** Pure `@noble/curves` + `@noble/hashes` signer supporting `cosmos-direct` (default for chain & `x/feegrant`), `eip712`, and `digest`.
- **`@injectivelabs/client/legacy-wallet` (`fromWalletStrategy`):** Bridges existing `@injectivelabs/wallet-core` `BaseWalletStrategy` instances for incremental app migration. `address` pins an account that the app has already listed, which hardware wallets need because each `getAddresses()` call of theirs returns the next page. An unknown wallet needs an explicit `type`.
- **Explicit `EIP712Domain`:** Injective's V1 and V2 EIP-712 domains define `salt: "0"` typed as `string` (and V1 defines `verifyingContract: "cosmos"` as `string`). Every `InjectiveTypedData` payload explicitly includes `types.EIP712Domain` so viem/wagmi produce exact matching signatures.
- **Default EIP-712 V2 & Pubkey Recovery:** EVM signers default to `SIGN_MODE_EIP712_V2`. When `getPubKey` is omitted, the client recovers the compressed secp256k1 pubkey from the EIP-712 signature and caches it internally per signer/address.

### Signing What Is Not a Transaction

```ts
const { address, signature } = await client.signer.signMessage({ message: 'Sign in' })
const { signature } = await client.signer.signTypedData(typedData, { signWith: 'session' })
```

- `signMessage` resolves with `{ type: 'eip191' | 'adr36', address, signature, pubKey }`: EIP-191 for `eip712` and `digest` signers, ADR-36 for Cosmos signers. An ADR-36 signature is verified with `pubKey` over the sign document. Wallets hash it with keccak256 or SHA-256, both are accepted, and a backend has to try both. Another account is an `AccountMismatchError`, and anything else a `SignerError`, such as the `personal_sign` or raw signatures of some legacy strategies. `signTypedData` resolves with `{ address, signature }`, and throws a `ValidationError` for Cosmos signers, which can't sign it.
- `signWith` defaults to `wallet` here, unlike in transactions, because a signature of the session has another address. `session` needs a local session key, not its grants.
- With `signWith: 'session'`, a message is always signed with EIP-191, even though the session signs transactions as `cosmos-direct`.
- Payload formats of a product (logins, orders of a backend) belong to the app.

### Accounts and Chains

- **Pinned account:** `fromViem` and `fromOfflineSigner` take the `address` option that `fromWalletStrategy` has. When the wallet answers with another account, signing throws an `AccountMismatchError` before anything is signed. Without it, the signer follows the wallet.
- **Every signature is checked:** the signer of an EIP-712 or EIP-191 signature is recovered and compared with the expected address, also when `getPubKey` made the recovery unnecessary. It catches a swapped hardware wallet or another passphrase. `v` is normalized for the broadcast too, not only for the recovery.
- **Wrong chain:** when `getChainId` answers something other than `evmChainId` or `ethereumChainId`, signing throws a `WrongChainError` with `walletChainId` and `supportedChainIds`, instead of building Ethereum's domain. The app switches the chain with its own wallet library. `fromViem` skips the check for local accounts, which sign for any chain, and uses `evmChainId`.
- **Rejections:** `UserRejectedError` also covers codes nested in `data.originalError` and Ledger's `0x6985`.
- `fromViem` provides `getPubKey` when the account has a `publicKey`, compressed.

---

## 7. Transaction Pipeline, Fee Modes & Sequence Management

### Unified Pipeline

Every write executes:

```text
build EncodedMsg[]
  → [optional authz MsgExec wrap (when autosign active & eligible, see `signWith`)]
  → [simulate / resolve gas & dynamic base fee]
  → reserve (accountNumber, sequence) via SequenceManager
  → sign (Direct / Amino / EIP-712 V2 / Digest)
  → broadcast (no auto-retry after transmission)
  → commit sequence on CheckTx acceptance
  → [optional wait for block inclusion]
```

### Four Supported Fee / Broadcast Modes

Configured as a client default and overridable per call:

| Mode            | Behavior                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `direct`        | Standard single-signer broadcast to chain gRPC; signer pays gas in INJ.                                                                                                                                                         |
| `feeGrant`      | Single-signer broadcast with `fee.granter` set (`x/feegrant`). Supports either an explicit `granter` address or automatic web3-gateway provisioning (with optional `fallbackToDelegation`). Not for EIP-712 signers, see below. |
| `feeDelegation` | Web3-gateway co-signing (2-signer Cosmos co-sign or EVM gateway prepare → sign → broadcast). What the gateway prepared must equal the request, see below.                                                                       |
| `feePayer`      | Caller supplies an external fee-payer address with either a `coSign(context)` hook or a `feePayerSignature` made in advance (which also needs fixed gas and timeout height).                                                    |

### Transaction Options

- `signWith?: 'session' | 'wallet'` on every write. By default, autosign routes what it can and `onIneligible` decides about the rest. `wallet` always uses the primary wallet, with the fee mode of the client. `session` never falls back: it throws what `onIneligible: 'throw'` does, so that an app can tell what needs a setup (`AutosignNotReadyError`) from what isn't allowed (`AutosignIneligibleError`), and a `ValidationError` on a client without autosign.
- `timeoutBlocks?: number` is relative to the latest block and defaults to 60. It excludes `timeoutHeight`.
- **Contract failures are `ChainError`s.** The simulation runs first, and one that the chain executed and rejected is a `ChainError` with the `rawLog`. `code` and `codespace` come from the `google.rpc.ErrorInfo` in `grpc-status-details-bin`, an exposed header that browsers can read, and any code means that the chain rejected it, in a message or before. Nodes without these details only tell by the text that a message failed, and `code` and `codespace` stay empty. Everything else about a failed simulation remains a `TransportError`.
- **Raw bytes in a log.** The chain writes addresses as raw bytes into some logs, e.g. when it rejects a fee grant, and those are rarely valid UTF-8. The answers that report on a transaction (`BroadcastTx`, `GetTx`, the broadcasts of the gateway, and the status details) are therefore read with `U+FFFD` in place of such bytes, so that `code` and `codespace` are never lost. It is an option of each of these calls, so it also works with a transport of the app. Everything else is still decoded strictly, above all what gets signed or compared before signing.
- **A full mempool** (`sdk` code 20) is a `MempoolFullError`, a subclass of `ChainError`. It is never retried automatically.

### Fee Delegation

**What the user signs is built locally.** For an EIP-712 signer the client builds the requested transaction itself, in V1 and V2, and signs only if the gateway prepared the same: chain id, account number, sequence, memo, timeout height, gas limit (when given), messages and their types. The fee payer has to be the one that the gateway names, and never the signer. The gateway chooses the fee amount, which its payer pays, and the gas when no limit was given. Anything else is an `UnexpectedResponseError` before the wallet is asked. When the preparation fails with a sequence mismatch, the client asks the chain for the sequence and prepares once more. It never takes over the sequence that the gateway names.

### Fee Grants

**EIP-712 signers can't use them.** The chain handles transactions with `ExtensionOptionsWeb3Tx` separately and ignores the granter there, so the user pays without knowing. `feeGrant` with an `eip712` signer is a `ValidationError` in V1 and V2, with or without a `granter`. `feeDelegation` works for them. The usual setup is `feeDelegation` for the client and `feeGrant` for autosign, since a client with `feeGrant` as its default can't send with an EIP-712 wallet.

**Lifecycle of automatic grants.** The gateway's `prepareTxPrerequisites` answers with a fee grant, the account and the latest block. Its answer as a whole is valid for 2 seconds only, but its parts live longer, so they are kept separately:

| Part                                         | Reused                                                                            | Then            |
| -------------------------------------------- | --------------------------------------------------------------------------------- | --------------- |
| Fee grant, per `(chainId, gateway, grantee)` | Until 60 seconds before `expiresAt`, while it covers the messages and the fee     | Requested again |
| Account number and sequence                  | Merged into the `SequenceManager`, which never goes backwards, for its 10 seconds | Fetched         |
| Latest height                                | 10 seconds: an older one only shortens the timeout. Not with `timeoutBlocks` < 60 | Fetched         |
| Gas price                                    | 10 seconds, or until CheckTx finds the fee too low (`sdk` 13)                     | Fetched         |

- **Requested only for what grants cover:** `MsgExec` and `MsgExecuteContractCompat`. For other messages the gateway isn't asked, because it would spend the sponsor's money for nothing.
- **Spending:** the fee has to fit in what remains of `spendLimit`. Fees are subtracted locally from the moment of signing, because the gateway doesn't see pending ones, and given back only after a definite failure: one that may have been sent stays subtracted. When too little remains, the gateway is asked once more. Nothing is recorded while a grant has no `spendLimit`.
- **Gateway down:** a cached grant that is still usable is used, also in its last 60 seconds.
- **At the same time:** transactions of one account share a request. When it fails, those that joined it make their own.
- **Rejected by the chain:** `sdk` 38 and 5, and `feegrant` 2, 3 and 7 at CheckTx. In a simulation the same codes count, but only when no message failed (`failed to execute message; message index: …` in the `rawLog`), because `sdk` 5 (insufficient funds) can come from the messages themselves. Without codes, only the texts of the `feegrant` errors and of `sdk` 38 count. Mainnet and devnet currently answer the simulation of a granter without an allowance with a bare HTTP 500 (`string field contains invalid UTF-8`), without code or text, so this case can't be recognized there. The cached grant is dropped, and its `revision` is reported with the next request (`rejectedFeeGrant`). The gateway doesn't replace a rejected grant until the allowance changes on chain.
- **All fetching happens outside of the account lock.** Only the choice of the height is made inside, for each attempt. What got older than 10 seconds while waiting for the lock is fetched again inside. A sequence from a warm-up that started before the account was invalidated is discarded.
- **Only automatic grants** have this lifecycle. With an explicit `granter`, the gateway isn't asked, there is no fallback, and a rejection stays a `ChainError`.
- **Hidden:** revisions, blockers, validity, granter and cache times are not public.

**`FeeGrantError`** has a `reason`: `unavailable`, `accountNotFound`, `notCovered`, `spent` or `rejected`. With `fallbackToDelegation`, each of them sends with `feeDelegation` instead:

- Before anything is signed (provisioning and simulation), this applies to every signer.
- After a rejection at CheckTx, it applies to the session key only, because another signer would be asked twice. **This is one of the two cases in which a transaction is sent again after transmission**, the other being the sequence resync. It is safe: the node definitively rejected the first one, which therefore never used its sequence. It never happens after an `AmbiguousBroadcastError`.
- The second attempt starts after the account lock is released, since delegation also locks the fee payer. Both attempts share one resync.
- An abort or a failed request after such a rejection never hides it: the `FeeGrantError` or the `SequenceMismatchError` is thrown.

### Confirmation Semantics

- Default (`confirm: 'included'`): resolves with full `TxReceipt` after block inclusion.
- Fast path (`confirm: 'broadcast'`): resolves immediately on mempool acceptance (CheckTx) with `{ txHash, waitForInclusion() }`, enabling rapid-fire pipelined trading.
- Broadcasts never auto-retry after transmission, except for the two definite rejections described in this section. From then on `send`, `multiSend` and `broadcastRaw` raise an `AmbiguousBroadcastError` carrying `txHash` when known, for a lost response as well as for a failure or timeout while waiting for the block. `waitForTx` and `waitForInclusion()` keep `TimeoutError` / `GrpcTransportError`, because repeating a wait is safe.
- Waiting polls through transient failures and stops only when aborted or when the node denies the request. A transaction that the node already has in its mempool (`sdk` code 19) counts as accepted.

### Built-In `SequenceManager`

- Enabled by default per `(network, address)`, injectable or opt-out for multi-process bots with external sequencers.
- Clients with the default transport share it by `(chainId, endpoints.grpc)`; a custom transport has its own.
- Tracks `accountNumber` and `sequence` as `bigint` with a 10s freshness window, deduplicates initial account fetches, and never regresses sequence backwards.
- Per-account mutex locks **only `reserve → sign → submit (CheckTx)`**, releasing as soon as the node accepts the tx into the mempool. The timeout height is resolved inside of it, aborting leaves the line, and requests time out after 30 seconds by default.
- On a confirmed pre-CheckTx sequence mismatch error, invalidates the reservation, fetches fresh chain state, and retries **at most once**.

---

## 8. Autosign / One-Click Trading (`@injectivelabs/client/autosign`)

Extracted and hardened from `true-current`'s production 1CT architecture as an optional `.extend(...)` module.

### Capabilities

1. **Key Derivation:**
   - **v1 (default, byte-compatible with `true-current`):** Primary wallet signs `"${product} session key v1 | ${network} | ${injectiveAddress}"` (Cosmos `signArbitrary` or EVM EIP-712 with configurable domain), then HKDF-SHA256 with the signature bytes as input key material, `salt = SHA256(payload)` and `info = "${payload}:deterministic autosign key v1:${index}"`, iterating `index` over `0..9` until a valid secp256k1 scalar is produced.
     - `network` is part of both the signed payload and the vault key. It defaults to the `name` of the client's `NetworkConfig` and can be set with `autosign({ network })`, because `true-current` signs its own network names (e.g. `internal`, `testnetSentry`): an app that has to keep existing session keys passes the same string.
   - **v2 (opt-in):** Primary wallet signs `"${product} session key v2 | ${chainId} | ${origin} | ${injectiveAddress}"`, so that the key also depends on the Cosmos chain id and on the origin. The origin is what the app says it is: it separates keys and is shown to the user, but it does not stop another site from asking for the same text. The EIP-712 domain is only `{ name, version: '2' }`, without a `chainId`, so that wallets sign it whatever chain they are connected to.
   - **Ephemeral (opt-in):** Random in-memory or vaulted keypair for apps that do not want deterministic re-derivation.
   - A key is only derived from a signature of the expected account: the signer of the EIP-712 data is recovered, and the account of a Cosmos wallet is checked again after it signed. Anything else is a `SignerError`.
2. **Pluggable `KeyVault`:**
   - Small async storage contract (`get`, `set`, `delete`, `clear`) keyed by `(product, network, primaryAddress)`.
   - Built-in adapters: `memoryVault()` (Node/tests/ephemeral) and `indexedDbVault()` (browser AES-GCM encryption with non-extractable `CryptoKey`).
   - A vault that can't be read throws an `AutosignVaultError`, and never answers that there is no key. `isCorrupt` tells that the entry itself is broken: only then does `setup()` derive the key again, and never an ephemeral one.
3. **Grant Lifecycle:**
   - `autosign.status()` — checks local key availability and live on-chain grants (never returns empty grants silently on RPC failure).
   - `autosign.planGrants({ granter?, sessionAddress? })` — diffs required grants against active on-chain grants, flagging grants below `renewThreshold` (default 30 days on a 90-day duration). Never asks the wallet or stores anything: without a local key and a `sessionAddress` it throws an `AutosignNotReadyError`. The standalone `diffGrants` does the same without a client.
   - Contract grants match one to one: a live grant for a contract that is not required is a mismatch, because it allows more.
   - `autosign.deriveKey()`, `autosign.grant()`, `autosign.setup()` (runs derive + missing grants), `autosign.renew()`. Calls of `setup()` at the same time for the same account share one run.
   - `autosign.revoke({ sessionAddress? }, { msgs? })` — submits on-chain `MsgRevoke` explicitly, kept separate from `autosign.clearLocalKey()`. Takes back every live grant of the session, also those that are no longer configured, and the configured ones of other grantees. With a `sessionAddress` it works without the local key. Authorizations of an unknown type are left alone, because they don't tell their message type: use `authz.revoke` for those. The standalone `prepareRevokes` builds the messages for a list of grants.
   - Supports both `GenericAuthorization` and scoped `ContractExecutionCompatAuthz`.
4. **Execution Safety:**
   - Creates an **immutable local `cosmos-direct` signer** per session (works natively with `x/feegrant`, no mutable shared strategy or key-blanking lease).
   - Derives `MsgExec` wrapping eligibility **strictly from active on-chain grants** (eliminating client-side allowlist drift).
   - Ineligible messages follow an explicit `onIneligible: 'fallback' | 'throw'` policy (default `'fallback'` to the primary signer). So does a vault that can't be read; failed requests are thrown either way.
   - `signWith` overrides the routing per call.
   - The `feePayer` fee mode is rejected in the options, because it signs for the primary wallet.
   - Cached grants are only used again when no other transaction started or ended since they were fetched. Grants read while a transaction of the primary wallet may still change them are never cached: until its inclusion is known, or for a minute when nobody waits for it.
   - All autosign transactions share the client's `SequenceManager`.

### Additions

```ts
await client.autosign.setup({
  // Approved together with the grants, in one transaction.
  msgs: ({ sessionAddress }) => client.rfq.prepareSetup({ sessionAddress, features: ['trade', 'tpSl'] }),
})

await client.autosign.warmUp()

const session = await client.autosign.getSessionSigner()
const signature = await session.signMessage(`Sign in: ${nonce}`)
```

- **Extra messages:** `setup()` and `grant()` take `msgs`, a list or a function of `{ granter, sessionAddress }` that runs once the key exists. They are sent with the missing grants in one transaction of the primary wallet, also when no grant is missing. `tx` is absent only when there is nothing to send at all. A list is checked before the wallet is asked for anything, and the result of a function once it ran. A `setup()` with `msgs` doesn't share the run of another call, which would drop them: it waits for that one and then starts its own.
- **Extra messages of a revocation:** `revoke()` takes `msgs` in the same form, for what the session may do apart from its grants. They follow the `MsgRevoke`s in one transaction of the primary wallet, and are sent also when no grant is left. When they can't be made, nothing is sent. The function gets the `sessionAddress` of the request, or else that of the local key. With neither, it is an `AutosignNotReadyError` that asks for the `sessionAddress`, before anything is sent.

```ts
await client.autosign.revoke(undefined, {
  msgs: ({ sessionAddress }) => client.rfq.prepareRevoke({ sessionAddress }),
})
```

- **Fees of a setup:** an automatic fee grant never covers it. Without `fallbackToDelegation` it is a `FeeGrantError` (`notCovered`), before the wallet is asked for a key when that is certain by then: the key will be new (`ephemeral`), or the list in `msgs` has a message that grants never cover. Otherwise the key is derived first, since the grants may still be live, with nothing to send.
- **`warmUp(options?): Promise<void>`:** fetches everything that the next transaction of the session needs (session key, authz grants, fee grant, account, height, gas price) as described in section 7. Calls at the same time share one run. It has no timer: the app decides when to call it, e.g. when a form opens and before a click. It throws a `WarmUpError` for the app to ignore or report, and a failed warm-up leaves the caches as they were and never blocks a transaction. A gas price that can't be fetched doesn't fail it, since a transaction does without it too. A warm transaction takes two requests before the wait for inclusion (simulate and broadcast), and one with a fixed `gas.limit`. A cold one takes five.
- **`getSessionSigner(): Promise<SessionSigner>`:** `{ address, evmAddress, pubKey, signMessage, signTypedData }`, for backends that accept signatures of the session. It throws an `AutosignNotReadyError` without a local key, and so does a signer that was obtained before `clearLocalKey()`. It never exposes the private key. This prevents leaking the key, not misusing it: whoever has the object can sign anything as the session.
- **Simulations** leave no unfinished send in the grant cache.

---

## 9. RFQ and TP/SL (`@injectivelabs/client/rfq`)

An opt-in extension: `client.extend(rfq())`. There are three ways to trade against quotes of market makers:

|                           | Server gateway                    | Client gateway                                              | SignSignSettle (experimental)          |
| ------------------------- | --------------------------------- | ----------------------------------------------------------- | -------------------------------------- |
| API                       | `trade`                           | `openQuoteStream` → `requestQuotes` → `prepareAcceptQuotes` | `experimental_tradeSigned`             |
| Contract call             | `accept_quote`                    | `accept_quote`                                              | `accept_signed_rfq`                    |
| User signs                | The transaction, after the quotes | The transaction, after the quotes                           | One EIP-712 request, before the quotes |
| Collects and picks quotes | Gateway                           | App                                                         | Gateway                                |
| Builds the transaction    | Gateway                           | This package                                                | Executor                               |
| Sends it                  | This package                      | This package                                                | Executor                               |
| Pays the fee              | Gateway co-signs                  | The fee mode in use                                         | Executor                               |
| `unfilledAction`          | Yes                               | Yes                                                         | No                                     |

### Configuration

`rfq(config?)` has endpoints and contracts per `chainId`, all of which can be overridden (`endpoints`, `contracts`), because devnet redeploys its contracts. Standalone actions take the same object as `options.config`:

|                  | `injective-1`                                    | `injective-888`                                 | `injective-777`                              |
| ---------------- | ------------------------------------------------ | ----------------------------------------------- | -------------------------------------------- |
| RFQ contract     | `inj12stwq95jet57edcu4a65r48r46s9rzrs938n8k`     | `inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk`    | `inj1j30wx6kjfsessdx5mlp32hqwklj48ufvxx6tyc` |
| SigAuth registry | `inj143vxmkxvcn5tlsgxqd27kwm0zrfmkfw43w8p4e`     | `inj1rektxpyh40cz8qdcgstwgq89lhts6dy849pn6e`    | `inj14224lpaf6t2q3vhp5yndvx5rx2fqfzkn9w6y72` |
| Gateway          | `https://rfq.gateway.grpc-web.injective.network` | `https://testnet.rfq.gateway.injective.network` | The indexer endpoint                         |
| RFQ service      | `https://rfq.grpc-web.injective.network`         | `https://testnet.rfq.injective.network`         | The indexer endpoint                         |
| Quote stream     | `wss://rfq.ws.injective.network`                 | `wss://testnet.rfq.ws.injective.network`        | The indexer endpoint                         |

The protos are in `@injectivelabs/indexer-proto-ts-v2` already.

### Who Signs

Everything here follows `signWith` and `onIneligible` like any transaction: the session when autosign is ready and allowed to, else the primary wallet or an error. That includes the EIP-712 payloads of TP/SL and SignSignSettle. An app that never wants a surprising prompt sets `onIneligible: 'throw'`.

|                       | Session            | `eip712` wallet | `cosmos-direct` wallet | `cosmos-amino` wallet |
| --------------------- | ------------------ | --------------- | ---------------------- | --------------------- |
| `trade`               | `PrepareAutoSign`  | `PrepareEip712` | `Prepare`              | `ValidationError`     |
| `prepareAcceptQuotes` | Yes                | Yes             | Yes                    | Yes                   |
| TP/SL, SignSignSettle | Needs a delegation | Yes             | `ValidationError`      | `ValidationError`     |

### Setup

The contract settles by moving the taker's funds and positions, so every trade needs grants **from the taker to the contract**, also without autosign. The session needs its own permissions on top.

| Feature             | Taker → RFQ contract (authz)                                                        | Taker → session                                        |
| ------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `trade`             | `cosmos.bank.v1beta1.MsgSend`, `injective.exchange.v2.MsgPrivilegedExecuteContract` | `MsgExecuteContractCompat` (authz, through `autosign`) |
| `orderbookFallback` | `injective.exchange.v2.MsgBatchUpdateOrders`                                        |                                                        |
| `otherSubaccounts`  | `injective.exchange.v2.MsgWithdraw`                                                 |                                                        |
| `tpSl`              | As `trade`                                                                          | As `trade` (to cancel), and SigAuth action 2           |
| `signedTrade`       | As `trade`                                                                          | SigAuth action 4                                       |
| `streamAuth`        |                                                                                     | SigAuth action 3                                       |

- `fetchSetup({ trader, sessionAddress?, features })` resolves with `{ isReady, missing, expiresAt? }`.
- `prepareSetup({ sessionAddress?, features })` returns the messages for what is missing or ends soon, or an empty list. Without a `sessionAddress` there are no delegations. Pass them to `autosign.setup({ msgs })`, or to `tx.send`.
- `rfqSessionGrants` is what goes into `autosign({ grants })`.
- `otherSubaccounts` is for every feature that trades from another subaccount than `0`. `setTpSl` and `experimental_tradeSigned` name it in `missing` when they need it.
- `streamAuth` is opt-in: it lets the session prove whose stream it is. Nothing else needs it.
- `prepareRevoke({ sessionAddress, trader? })` returns the messages that end every live SigAuth delegation of the account to that session, for the actions 2, 3 and 4, or an empty list. Without them, `autosign.revoke()` leaves the delegations as they are, and whoever has the session key can sign until they expire: pass it as `autosign.revoke(undefined, { msgs })`, or to `tx.send`.
  - It doesn't need the session's key. A failed lookup throws, and never looks like there is nothing to revoke.
  - It leaves the grants of the account to the RFQ contract, which are not about the session.
  - The contract checks a delegation when it executes, so **TP/SL orders that the session signed no longer execute** after that. Set them again with the wallet.
- Grants last 90 days and are renewed 30 days before their end, like those of autosign, with the same options.

### Trading Through the Server Gateway

```ts
const result = await client.rfq.trade({
  marketId: '0x...',
  direction: 'long',
  quantity: '10',
  margin: '50',
  worstPrice: '25.5',
  unfilledAction: { type: 'limit', price: '25' }, // optional
})

result.filledQuantity // may be less than asked for
```

1. Validate the order. Either `margin` or `reduceOnly: true` is required (the contract takes a margin of `0` for the latter), and `worstPrice` always is.
2. Inside the account lock: reserve the sequence, ask the gateway to prepare the transaction, **check it**, sign it, and send it with the two signatures. The gateway builds the sequence into the transaction, so the lock lasts for as long as it waits for quotes (`quotesWaitMs`, at most 5000).
3. Wait for the block and read the fills from the `rfq-accept-quote` event.

**The prepared transaction is never trusted.** Before signing, it has to be exactly what was asked for, or an `UnexpectedResponseError` is thrown:

- One `MsgExecuteContractCompat` from the taker to the configured contract, without funds, or one `MsgExec` of the session around it.
- An `accept_quote` with the market, direction, quantity, margin, worst price, unfilled action, subaccount and cid of the order.
- The signer's own key, account number and sequence; a fee payer that is not the signer or the taker, and no fee granter.
- The memo that was asked for, a timeout height, and nothing else in the body.
- For EIP-712, the same checks on the typed data, plus its domain and chain id.

The gateway may only decide the gas, the fee, the timeout height, the `rfq_id` and the quotes. The package takes those over, builds the transaction itself, and compares the bytes (or the hash of the typed data) with the prepared ones. So a field that nobody thought of fails the check too. A wallet that edits the transaction while signing is a `SignerError`, because the fee payer signed the original.

`feeMode`, `gas`, `timeoutHeight` and `timeoutBlocks` are not options here, because the gateway decides them: passing one is a `ValidationError`.

**No second trade.** The gateway never has the signature of the signer, so nothing it prepared can execute on its own. A definite sequence mismatch leads to one new preparation, like the resync of any transaction, and a wallet is asked again only then. When it was the sequence of the fee payer, the gateway is told the right one, and the new transaction uses the same sequence of the signer as the refused one. Everything unclear after the transaction was handed over is an `AmbiguousBroadcastError` with the hash, also when the fills of a transaction that succeeded can't be read.

A gateway without quotes is a `NoQuotesError`, expired ones are a `QuotesExpiredError`, and any other refusal is an `RfqRefusedError`. So is a failed preparation whose text reads like a sequence mismatch: only the node's answer to a transaction changes the sequence of the account. Missing grants of the taker are not checked in advance: the transaction fails on chain with a `ChainError`.

`trade` resolves with `{ txHash, rfqId, receipt, fills, filledQuantity, averagePrice, unfilledQuantity }`. **A transaction that succeeded can be a partial fill.** With an `unfilledAction`, `fallbackQuantity` is what the contract passed on to the orderbook, which doesn't prove that an order was placed. With `confirm: 'broadcast'`, `waitForInclusion()` resolves with that result.

### Building Blocks of the Client Gateway

```ts
const stream = await client.rfq.openQuoteStream()
const { rfqId, quotes } = await stream.requestQuotes(order)
const picked = await pickQuotes(quotes) // up to the app: for how long, how many, which

const msg = await client.rfq.prepareAcceptQuotes({ order, rfqId, quotes: picked })
const receipt = await client.tx.send(msg, { gas: { limit: 3_000_000n }, timeoutBlocks: 30 })

parseRfqFills(receipt)
```

- **`openQuoteStream`** connects the bidirectional `TakerStream` over a WebSocket (subprotocol `grpc-ws`). It can be opened early and serves any number of requests. `rfq({ webSocket })` is for runtimes without a global one, such as Node 20.
- **Authentication:** the session signs the challenge of the server without asking, but only once it was authorized to (`streamAuth`), because the server refuses it otherwise. The primary wallet is only asked with `authenticate: true`, because authentication is optional. Without either, the stream is not authenticated. The delegation is only looked up when there is a session. When the wallet or the session signed with `authenticate: true` and the server doesn't accept it, that is an `RfqRefusedError`.
- **`requestQuotes`** resolves once the server acknowledged the request. `quotes` is a `Subscription<RfqQuote>` that leaves out quotes of another request, market, direction or taker. `indicative: true` asks for prices that can't be accepted. The server gives those requests no `rfqId`, so their quotes are matched by market, direction and quantity: a price for another quantity never counts, and requests with the same terms share theirs. A price that the server already knew names the request with its `clientId`, is the whole answer, and ends that subscription.
- **`prepareAcceptQuotes`** keeps the order of the quotes, which is the one the contract fills them in. It rejects an empty list, quotes that belong to another request, and indicative ones. It doesn't check expiry or how many quotes the contract takes: each quote has its `expiry`, and the contract skips those it can't fill.
- **No reconnect.** When the connection drops, open requests end with a `StreamError`, because their quotes are lost.
- **No defaults for collecting or picking quotes.** They are what a product competes with.

### TP/SL

An account has one pair of take-profit and stop-loss orders for each market, **whatever the subaccount**: the server takes one active order for each account, market and trigger type. It doesn't tell which subaccount an order is for, so `setTpSl` can't replace the pair of another one, and fails with a `TpSlIncompleteError`. Cancel that pair first, with its `subaccountNonce`. The contract can't cancel one of them, and **one execution, even a partial one, invalidates both**. The API shows that by replacing the whole pair:

```ts
await client.rfq.setTpSl({
  marketId: '0x...',
  positionDirection: 'long',
  quantity: '10',
  takeProfit: { triggerPrice: '30', worstPrice: '29', minFillQuantity: '1' },
  stopLoss: { triggerPrice: '20', worstPrice: '18', minFillQuantity: '1' },
})
```

- A side that is left out is removed. At least one is required: `cancelTpSl({ marketId })` removes both.
- `worstPrice` and `minFillQuantity` have no default, because both decide how the user is protected: a high minimum may never fill, and a low one leaves a rest without protection.
- `worstPrice` has to be within 20% of `triggerPrice`. The contract refuses prices further than that from the mark price, so the order could not execute when it triggers.
- `expiresInMs` defaults to 90 days, or to the end of the grants or the delegation if that is sooner. A longer one than those last is an `RfqSetupRequiredError`. The most is 100 years.
- Orders that expired while they were being signed are a `ValidationError`, before anything is cancelled.
- `worstPrice` times `quantity` has to reach the minimum notional of the market. The app has to check that: loading the market here would add 11.6 KB gzip to the extension. The server only refuses such an order after the cancellation, which leaves the position without that side.

`setTpSl` works in this order, so that rejecting a prompt keeps the old protection:

1. Read `taker_intent_state`, the open orders of the market and the setup. Missing grants are an `RfqSetupRequiredError`.
2. Sign both sides. When there is something to replace, sign them for the next lane version.
3. Send `cancel_intent_lane`, if there is something to replace, and wait for the block. If the lane version is not the expected one, sign again.
4. Submit both sides. The service learns about the cancellation with a delay, so `AlreadyExists` is retried for a few seconds.

There is a moment without protection between 3 and 4. If a side can't be submitted, or signed again, or the outcome of the cancellation is unknown, the call throws a `TpSlIncompleteError`. Its `cause` is what went wrong, such as the `AmbiguousBroadcastError` with the `txHash`. Errors that prove that nothing was cancelled are thrown as they are.

`placed`, `missing` and `uncertain` name each requested side exactly once. After a lost response, the open orders are listed before that side is submitted again. The last look is not bound to the `signal` of the caller, and takes about 3 seconds at most. A side is only `uncertain` when that look failed too: list the orders before setting it again.

`cancelAllTpSl()` cancels in all markets. `listTpSl({ trader?, marketId?, status? })` returns `Paginated<TpSlOrder>`, and `subscribeTpSl({ trader?, marketId? })` returns their updates from the `TakerStream`. That stream does reconnect, since a list shows what was missed. The server can require a proof of whose stream it is: the session gives it once it has `streamAuth`, the wallet only with `authenticate: true`. The statuses are `pending`, `completed`, `failed`, `cancelled` and `expired`.

### SignSignSettle (Experimental)

`experimental_tradeSigned(order, options)` signs one `SignedRfqRequest` (schema version 2) and gives it to the executor. The prefix means that it can change in any release: contract v0.3.0 is recent, and the feature can be switched off in the contract.

- The relayer, longest lifetime and accepted chains come from the gateway's configuration. Third parties can't settle these requests themselves.
- `minFillQuantity` defaults to the whole quantity. `maxFeeRate` and `maxTakerFunds` set the caps of the contract, and leaving them out means no cap. For reduce-only orders, `maxTakerFunds` doesn't include the exchange fee.
- `expiresInMs` defaults to 10 seconds, or less if the gateway allows less.
- `clientId` makes the submission idempotent. The app can pass its own to find the settlement again after a reload, with `experimental_fetchSettlement({ clientId })` or `experimental_subscribeSettlement({ clientId })`. One that was used for another request is an `RfqRefusedError` with the code `ALREADY_EXISTS`, never the result of that other trade.
- It resolves with the fills once settled. **A failed transaction is not final**, since the executor can try until the deadline. If the outcome is still unknown 15 seconds after the deadline, or it is aborted after the submission, it throws a `SettlementUncertainError` with the `clientId`.

### Trying Something Else

`isDefinitelyNotExecuted(error)` tells whether the app can try another mode, or the orderbook, without risking a second trade. It is for the errors of `trade`, of its handle and of `experimental_tradeSigned`, not for those of other calls, such as looking up a settlement. It is `true` for validation errors, rejected prompts, `NoQuotesError`, `QuotesExpiredError`, `RfqSetupRequiredError` (with `missing`), refusals of the server (`RfqRefusedError`), errors of autosign before anything was sent, a `FeeGrantError`, and transactions that failed on chain. It is `false` for an `AmbiguousBroadcastError`, a `SettlementUncertainError` and every error it doesn't know. That includes a `TimeoutError` or a `GrpcTransportError`: `trade` only throws one when the node took nothing, but `waitForInclusion()` throws the same classes for a transaction that was sent.

Once a trade was sent, only the chain can tell that it didn't happen. So the only error of the handle for which it is `true` is the `ChainError` of a transaction that failed. An invalid option of `waitForInclusion()` is an `AmbiguousBroadcastError` with the `txHash` and the `ValidationError` as its `cause`, and a failed lookup is never a `ChainError`, whatever its text says. After submission, `experimental_tradeSigned` throws a `SettlementUncertainError` in the same cases.

---

## 10. Referral (`@injectivelabs/client/referral`)

`client.extend(referral())`, with the contract per `chainId` and an override like in `./rfq`: `inj1h0al4r880qqzkq8kwhrylzums336ggzhsdanyr` (`injective-1`), `inj13m90md73kyg90rmuluvjj7qcukeltrkdvs90jl` (`injective-888`), `inj14483x4pm76hwpzyvj56ccarl8kls3tdy7p8xfx` (`injective-777`).

- `fetchReferral({ address })` and `fetchCode({ referrer })` query the contract, and resolve with `undefined` when there is none.
- `applyCode({ code })` and `prepareApplyCode({ code })` execute `register_invitee`.
- `signCreateCode({ code, expiresAt? })` signs the `CreateReferrerCode` typed data and resolves with `{ referrer, code, expiresAt, evmChainId, signature }`. It expires after 5 minutes by default and 10 at most. The primary wallet signs it, or the session with `signWith: 'session'`. **The app submits it** to the backend of the programme, so `tc-abacus-proto-ts-v2` is not a dependency. Codes are permanent.
- Statistics, earnings and eligibility are up to the app and its backend.

---

## 11. Ledger, Trezor and Privy

They become viem accounts, so that `fromViem` signs with them and any viem or wagmi code can use them. The app picks the vendor library, loads it when needed and passes it in.

### `@injectivelabs/client/accounts`

```ts
export type StoredAccount = {
  readonly address: Hex
  readonly publicKey?: Hex
  readonly path?: string
}

ledgerToAccount(account: StoredAccount, getSession: () => Promise<LedgerSession>): LocalAccount
readLedgerAccounts(session: LedgerSession, paths: readonly string[]): Promise<StoredAccount[]>

trezorToAccount(account: StoredAccount, connect: TrezorConnectLike): LocalAccount
readTrezorAccounts(connect: TrezorConnectLike, paths: readonly string[]): Promise<StoredAccount[]>

privyToAccount(account: StoredAccount, getProvider: () => Promise<Eip1193Provider>): LocalAccount

type LedgerSession = {
  readonly dmk: LedgerDmk // a DeviceManagementKit, used for `sendApdu`
  readonly sessionId: string // what `dmk.connect` resolves with
  readonly signer: LedgerEthSigner // new SignerEthBuilder({ dmk, sessionId }).build()
}

derivationPaths.ledgerLive(index)  // 44'/60'/{index}'/0/0
derivationPaths.ledgerMew(index)   // 44'/60'/0'/{index}
derivationPaths.trezorBip44(index) // 44'/60'/{index}'/0/0
derivationPaths.trezorBip32(index) // 44'/60'/0'/0/{index}
```

- **Listing is explicit:** the app asks for the paths of a page, and nothing remembers where the last one ended.
- **`publicKey`** is set after `toAccount`, which drops it, and uncompressed, as viem expects. A stored one that is not of the address is refused. Each account checks the signer of every signature, since devices differ in `v` and can be swapped. `v` is only a hint: a Ledger returns the lowest byte of the one of EIP-155.
- **Rejections** are `UserRejectedError`s with the `code` 4001, which wagmi and other viem code look for.
- **Ledger** targets the Device Management Kit and its Ethereum signer. `hw-app-eth` is deprecated and not supported. Typed data is signed as such first. If that fails for any reason but a rejection, viem hashes it and the device signs the hashes, with the APDU `E0 0C 00 00`. The fallback of the vendor's library can't be used, because it recomputes the domain and fails on Injective's. The device needs blind signing enabled for it, and the error says so when it is not. When the hashes fail for another reason, such as a locked device, the first failure is thrown.
- **Trezor** targets Connect 10. Both hashes are always passed: Model One signs nothing else, and Connect computes a wrong one for a `salt` of `'0'`. It signs legacy and EIP-1559 transactions. It is untested on a real device until QA.
- **Privy** signs typed data as such, unless its service refuses Injective's domain. In that case the hash is signed with `secp256k1_sign` (see section 13), also when Privy signed the typed data of another domain than it was given. A rejection never gets there. Transactions are always signed as a hash, for any chain. Login, session and creation of wallets stay in the app.

### `@injectivelabs/client/wagmi`

```ts
import { ledger, trezor, privy } from '@injectivelabs/client/wagmi'

const config = createConfig({
  chains: [injective],
  transports: { [injective.id]: http() },
  connectors: [ledger({ getSession, selectAccount }), trezor({ connect: TrezorConnect, selectAccount }), privy({ getWallet })],
})

const wallet = await getWalletClient(config, { chainId: injective.id })
const client = createClient({ signer: fromViem(wallet) })
```

- All three are made with `localAccountConnector(source)`, which is public for other wallets. A source has an `id`, a `name`, `selectAccount()`, `toAccount(stored)` and optionally `isAvailable(stored)`, which decides whether a reload may restore the account. Its `getClient` returns a client with the local account, pinned to the chain that was asked for.
- `createAccountProvider({ account, chains, transports, chainId? })` is an EIP-1193 provider around a viem account, for libraries that only take one, such as bridges. It has a stable identity for as long as the account is connected. It signs with `personal_sign`, `eth_signTypedData_v4` and `eth_sendTransaction`, switches between `chains`, and refuses `eth_sign`, `eth_signTransaction` and the other `wallet_` methods. The rest goes to the RPC. Before the connection `getProvider()` of the connector is `undefined`.
- **Reload:** the connector restores the `StoredAccount` from the storage of wagmi without touching the device, which is only opened for the first signature. Privy needs its session restored before `reconnect()`.
- **Gestures:** browsers open WebHID and popups only shortly after a click. Call `warmUp()` or prepare the transaction before it, not between the click and the signature.
- **Browser wallets** use the connectors of wagmi. Two things they leave to the app: a timeout for a chain switch that never answers, and adding the chain for wallets that answer `-32600` instead of `4902`.

What only a person can check is in [ACCOUNTS_CHECKLIST.md](./ACCOUNTS_CHECKLIST.md).

---

## 12. Error Model

- All thrown errors inherit from `InjectiveClientError` with standard ES `ErrorOptions` (`{ cause }`) and structured fields (`code`, `codespace`, `txHash`, `status`).
- Core error classes:
  - `ValidationError` (Valibot input failure, carries flattened issue paths)
  - `SignerError` & `UserRejectedError`
  - `TransportError` (`HttpTransportError`, `GrpcTransportError`, `StreamError`, `TimeoutError`)
  - `ChainError` (on-chain CheckTx/DeliverTx failure with raw `codespace`, `code`, `rawLog`, `txHash`)
  - `SequenceMismatchError`
  - `UnexpectedResponseError` (the server answered with something the client does not support, e.g. a module account)
  - `AmbiguousBroadcastError` (the tx was sent, but its outcome is unknown; carries `txHash`; not a `TransportError`)
  - `AutosignError` (`AutosignNotReadyError`, `AutosignIneligibleError`, `AutosignVaultError`)
  - `AccountMismatchError` & `WrongChainError` (both `SignerError`s), `MempoolFullError` (a `ChainError`)
  - `FeeGrantError` (with a `reason`)
  - `RfqError` (`NoQuotesError`, `QuotesExpiredError`, `RfqRefusedError`, `RfqSetupRequiredError`, `TpSlIncompleteError`, `SettlementUncertainError`), exported from `./rfq`
- **Paired error unions & runtime guards:** Every public action exports a deduplicated error type union and a same-named guard via `makeErrorGuard(...)`:

```ts
export type FetchBalanceError = TimeoutError | ValidationError | GrpcTransportError
export const FetchBalanceError = makeErrorGuard(TimeoutError, ValidationError, GrpcTransportError)
```

- Every class has a literal `name`, so unions narrow with a `switch` and guards don't collapse to `never`. The writes share `TxWriteError` (`src/tx/errors.ts`), which includes `FeeGrantError`.

- `packages/exceptions` (65 KB legacy error catalog) is excluded from core.

---

## 13. Monorepo Integration & Phased Rollout

### Workspace & CI Integration

- `packages/client` sits automatically inside pnpm's `packages/*` workspace glob and Turborepo pipeline.
- Keep `"private": true` in `packages/client/package.json` until v1 is ready for npm release and npm OIDC trusted publishing is configured for `@injectivelabs/client` (prevents unintended publishes via `.github/workflows/publish.yaml`).
- Wire `packages/client` aliases into `vitest.config.ts`, add client build/test/bundle-size checks to `.github/workflows/ci.yaml`, and add the root `AGENTS.md` pointer to `packages/client/AGENTS.md`.
- Existing workspace packages remain 100% untouched.
- Until v1, apps in other repositories use a local link. It links `dist`, so run `build:watch` next to the app. The linked package resolves its own `viem` and `@wagmi/core`: apps that use `./accounts` or `./wagmi` should dedupe both in their bundler.
- TypeScript consumers need `skipLibCheck`, because the declarations of `core-proto-ts-v2` have errors. The fix belongs to the proto generator.

### Delivery Slices

| Slice                                  | Scope                                                                                                                                                                                                                                                                                                                                                                           | Exit Criteria                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Slice 1: Foundation + Proof**        | Scaffolding, `tsdown.config.ts`, Vitest/CI/bundle-size wiring, `createBaseClient`, immutable `.extend()`, `withSigner()`, `NetworkConfig` + `forkNetwork`, shared gRPC-web `RpcTransport`, `Paginated<T>`, `InjectiveClientError` + `makeErrorGuard`, `SequenceManager`, signers (`./viem`, `./cosmos`, `./local`), unified tx pipeline (all 4 fee modes), `bank` + `tx` scopes | End-to-end tests passing (unit + live/mocked integration), `type-check` & `lint` green, single-query & single-write bundle budgets met                                                                                                                                                        |
| **Slice 2: Core Chain + Autosign**     | `authz`, `feegrant`, `staking`, `wasm` scopes; `@injectivelabs/client/autosign` extension (v1-compatible HKDF derivation verified against `true-current` test vectors, `memoryVault`, `indexedDbVault`, grant diff/setup/renew/revoke, grant-derived `MsgExec` routing)                                                                                                         | All chain scopes + autosign unit/integration tests passing, byte-identical v1 key derivation proof                                                                                                                                                                                            |
| **Slice 3: Trading, Streams & Bridge** | `spot`, `derivatives`, `portfolio` scopes (human-readable defaults, internal `WeakMap` metadata cache + tick-mismatch auto-refetch, raw/explicit-market bypass, default subaccount `0`), unified async-iterable `Subscription<T>` streams, batteries-included `createClient`, `./legacy-wallet` (`fromWalletStrategy`) bridge                                                   | Full v1 scope coverage, stream reconnect/metadata tests, full-client ≤ 195 KB gzip budget met, ready for incremental adoption in `true-current`                                                                                                                                               |
| **Slice 4: Foundations**               | `./extension` toolkit and all scopes moved to `defineExtension`, `client.network`, `signer` scope, `signWith`, `timeoutBlocks`, `endpoints.broadcast`, pinned accounts, wrong-chain and signature checks, `feeGrant` rejected for EIP-712, contract failures as `ChainError`, `MempoolFullError`, a Vitest config of the package                                                | An extension with a read, a write from a generated message, and state type-checks and runs against `dist` with public imports only; type tests for read-only and signing clients; budgets unchanged                                                                                           |
| **Slice 5: Autosign & Fees**           | Fee grant lifecycle and `FeeGrantError`, fallback after a rejected grant, `warmUp`, `getSessionSigner`, `msgs` in `setup` and `grant`                                                                                                                                                                                                                                           | A session record written by `true-current` can be read and derives the same key; request counts of cold and warm transactions are asserted; mainnet run: setup, sponsored order, cancellation, margin, withdrawal                                                                             |
| **Slice 6: RFQ & Referral**            | `./rfq` (server gateway, client gateway, TP/SL, experimental SignSignSettle) and `./referral`                                                                                                                                                                                                                                                                                   | Tampered gateway answers are rejected for each check of section 9; mainnet run: setup in one transaction, a trade through both gateways, TP/SL set, replaced and cancelled, each with the session and with the primary wallet; SignSignSettle where it is enabled, without blocking the slice |
| **Slice 7: Accounts**                  | `./accounts`, `./wagmi`, optional peers                                                                                                                                                                                                                                                                                                                                         | Mocked devices sign V1 and V2 payloads that the client verifies; manual checklist on a real Ledger and a real Privy account: list, connect, reload, sign a transaction, a large batch, typed data of another chain, an EVM transaction, reject                                                |

Slice 7 only needs slice 4, so it can go in parallel with 5 and 6. With 4 to 6, `true-current` can drop `MsgBroadcaster`, `Msg*` and `PrivateKey`, using `./legacy-wallet` for the primary wallet. With 7, it can drop `@injectivelabs/wallet-*` and the bridge.

**Mainnet runs** are opt-in scripts with a key from the environment and small amounts. They never run in CI, print what they are about to send, and close or cancel what they opened. They are in `scripts/mainnet`, and send only with `--send`.

**Trezor** is tested by QA later. Until then it is documented as untested, and it doesn't block slice 7.

### To Be Checked While Building

Facts, not decisions. Each can change a detail of the slice it belongs to.

| Fact                                                                                                                                                 | Slice | If it is otherwise                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------- |
| Message types and limits of the gateway's fee grants in production (from its source: two types, 24 hours, 0.0352 INJ, reused down to 4.4M gas)       | 5     | Adjust the list of types. The gateway can return a grant that is too small for a big RFQ trade |
| The gateways accept transactions of a primary wallet (`Prepare`, `PrepareEip712`). _The gateway's source does; the mainnet run has to confirm it_    | 6     | Leave primary wallets out of `trade` until they do                                             |
| The service accepts TP/SL and SignSignSettle signed by a primary wallet. The contract does. _Its source does too; the mainnet run has to confirm it_ | 6     | Require the session for them                                                                   |
| The signed RFQ methods are served over gRPC-web. `true-current` uses their HTTP twins. _Checked on mainnet and testnet: they are_                    | 6     | Use HTTP                                                                                       |
| Other origins may call the gateways, and get their fees paid. _Checked: any origin may call them. Whether fees are paid is still open_               | 6     | Document who can use `./rfq`                                                                   |
| Privy's `eth_signTypedData_v4` accepts Injective's domain. A comment in the legacy package says that it may not                                      | 7     | Sign the hash                                                                                  |
