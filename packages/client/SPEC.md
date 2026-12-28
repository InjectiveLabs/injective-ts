# `@injectivelabs/client` — Architecture & Design Specification

This specification records the agreed design for `@injectivelabs/client`, a modern, tree-shakeable, ESM-only TypeScript SDK for Injective.

For day-to-day coding and API guardrails when working in this package, see `packages/client/AGENTS.md`.

---

## 1. Goals, Non-Goals & Lifecycle

### Goals
- **High-level by default, low-level when needed:** Easy to build with out of the box (human-readable amounts, automatic market/tick scaling, default subaccounts, confirmed txs) while giving bots and power users direct access to raw units, CheckTx-fast broadcasts, atomic multi-message batching, and standalone tree-shakeable actions.
- **Composable `client.scope.method` API:** Scoped namespaces with immutable `.extend(...)` composition and compile-time read/write safety.
- **Loosely coupled signers:** First-class support for EVM (`viem`/wagmi), Cosmos (`OfflineSigner`), local private keys, and custom/MPC/HSM signers with zero runtime peer dependencies.
- **Full Injective broadcast & 1CT story:** Native support for `direct`, `feeGrant`, `feeDelegation`, and `feePayer` broadcasting, built-in sequence management, and a reusable `@injectivelabs/client/autosign` extension.
- **Coexistence → retirement path:** Live cleanly in `packages/client` alongside existing workspace packages without modifying them, with zero runtime dependency on `sdk-ts` or `wallet-*` so legacy packages can be retired over time.

### Non-Goals (v1)
- No CommonJS output (ESM-only).
- No Node.js polyfills in core (runtime-neutral Fetch + Web Crypto targeting modern browsers, Node 20+, Bun, Deno, and Cloudflare Workers).
- No iEVM JSON-RPC wrapper (use `viem` directly against Injective EVM chain IDs `1776` / `1439`).
- No high-level ethers v5/v6 `signTypedData` wrapper in v1 (ethers rejects Injective's non-standard EIP-712 domains; raw EIP-1193 / digest adapters can be added as a separate subpath later).
- No hardcoded OFAC/compliance checks in core broadcast paths.
- Specialized product modules (Mito, OLP, Governance, Auction, Insurance, Peggy/Bridge, RFQ) are deferred to follow-on `.extend(...)` scopes/packages.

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
    ├── actions/            # Standalone tree-shakeable functions + Valibot schemas + scope decorators
    │   └── trading/        # Internal: what spot, derivatives and portfolio share (indexer calls, market cache, orderbook sync)
    ├── autosign/           # Composable autosign extension (HKDF key derivation, vaults, grants, MsgExec)
    ├── client/             # createBaseClient, createClient, immutable .extend(), withSigner()
    └── index.ts
```

Dependency flow is strictly one-way: `types` + `errors` → `encoding` + `transport` → `signers` + `tx` → `actions` + `autosign` → `client`.

### Subpath Exports Map
All exports provide `import` and `types` conditions only:

| Subpath | Contents |
|---|---|
| `.` | `createClient`, `createBaseClient`, `mainnet`, `testnet`, `devnet`, `forkNetwork`, core types & errors |
| `./actions` | Re-export of scope decorators (`bank`, `staking`, `authz`, `feegrant`, `wasm`, `tx`, `spot`, `derivatives`, `portfolio`) and action utilities |
| `./actions/<scope>` | Standalone tree-shakeable action functions + scope decorator for `<scope>` |
| `./viem` | `fromViem(walletClientOrAccount)` (works directly with wagmi `getWalletClient` / `useWalletClient`) |
| `./cosmos` | `fromOfflineSigner(signer)` (Keplr, Leap, CosmJS `OfflineDirectSigner` / `OfflineAminoSigner`) |
| `./local` | `fromPrivateKey(hexOrBytes)` (supports both `cosmos-direct` and `eip712` / `digest`) |
| `./legacy-wallet` | `fromWalletStrategy(strategy, { type?, address?, eip712Version?, ethereumChainId? })` (migration bridge for existing `@injectivelabs/wallet-*` apps) |
| `./autosign` | `autosign(...)` extension, `deriveAutosignKey`, `memoryVault`, `indexedDbVault`, `diffGrants`, `prepareRevokes` |
| `./encoding` | `inj1` / `0x` address conversion, subaccount ids, Direct / EIP-712 / Amino encoders, decimal & tick-scaling utilities |

### Runtime Dependencies
Keep runtime dependencies lean and exact-aligned with the monorepo:
- `@protobuf-ts/runtime` & `@protobuf-ts/grpcweb-transport`
- Exact-pinned `@injectivelabs/*-proto-ts-v2` packages actually consumed by v1 (`@injectivelabs/core-proto-ts-v2`, `@injectivelabs/indexer-proto-ts-v2` — exact versions matching `sdk-ts` to prevent duplicate proto copies)
- `valibot` (tree-shakeable runtime input validation)
- `@noble/curves`, `@noble/hashes`, `@scure/base` (secp256k1, keccak256, SHA-256/HKDF, bech32)

Zero runtime dependency on `sdk-ts`, `wallet-*`, `exceptions`, `utils`, `networks`, `axios`, `rxjs`, `cosmjs`, `viem`, `ethers`, or `bignumber.js`.

### Build & Bundle Budgets
- Dedicated `packages/client/tsdown.config.ts`: `format: ['esm']`, `platform: 'neutral'`, `dts: true`, `sourcemap: true`, `onlyBundle: []` (fails if any undeclared dependency would be bundled).
- CI esbuild bundle-size checks (minified + gzipped, browser ESM) against the official generated protos (no hand-written proto rewrites; budgets will tighten once `protoV2` emits `/*#__PURE__*/`). The fee delegation client is optional and reported separately:
  - `createBaseClient` + single query (`fetchBalance`): **≤ 35 KB gzip**
  - `createBaseClient` + single write (`bank.send`) + `fromViem`: **≤ 85 KB gzip**
  - Full `createClient`: **≤ 195 KB gzip**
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
- `.extend(decorator)` returns a **new shallow-copied client** without mutating the original.
- Accidental property/namespace collisions throw synchronously at extend time (overriding requires an explicit opt-in if ever supported).
- Internal handles (transports, sequence manager, signer, extension registry, internal caches) live behind private symbols or module-scoped `WeakMap`s so they can never collide with scope names.
- Every registered decorator is recorded on the client. Calling `client.withSigner(signer)` returns a new signing client with **all previously registered extensions replayed** in order against the upgraded client.
- Decorators can declare distinct read-only vs signing method sets (modeled on `@polymarket/client`'s dual-signature decorators): write methods are omitted from the type of a read-only client so calling `readOnlyClient.bank.send(...)` is a compile-time error.

### Standalone Actions & Scope Decorators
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

| Scope | Category | Responsibility |
|---|---|---|
| `bank` | Chain | Balances, supply, denom metadata, transfers (`send`, `multiSend`) |
| `staking` | Chain | Validators, delegations, rewards/unbonding, `delegate`, `undelegate`, `redelegate` |
| `authz` | Chain | Grants inspection (`listGranterGrants`, `listGranteeGrants`), `grant`, `revoke`, `exec` |
| `feegrant` | Chain | Fee allowances (`fetchAllowance`, `listAllowances`), `grant`, `revoke` |
| `wasm` | Chain | Smart contract queries, contract info, `execute`, `instantiate`, `migrate` |
| `tx` | Chain | `simulate`, `send`, `broadcastRaw`, `fetchTx`, `waitForTx`, `fetchAccount` |
| `spot` | Workflow | Spot markets, orderbooks, trades, subaccount orders, `placeLimitOrder`, `placeMarketOrder`, `cancelOrder`, `batchUpdateOrders`, `subscribeOrderbook`, `subscribeTrades` |
| `derivatives` | Workflow | Perpetual & expiry markets, orderbooks, positions, funding, `placeLimitOrder`, `placeMarketOrder`, `cancelOrder`, `increaseMargin`, `decreaseMargin`, `batchUpdateOrders`, `subscribeOrderbook`, `subscribePositions` |
| `portfolio` | Workflow | Unified account balances, subaccounts and their balances, positions, `deposit`, `withdraw`, `transferBetweenSubaccounts`, `transferToSubaccount`, `subscribePortfolio` |
| `autosign` | Extension (`./autosign`) | Session key derivation, encrypted vault, grant planning/setup/renewal/revocation, transparent `MsgExec` routing |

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
- **Validation:** Validate user inputs at public action boundaries with `valibot` (`parseUserInput`). Responses are transformed into clean domain objects without heavy runtime response validation.

---

## 5. Networking, Transports & Streaming

### `NetworkConfig`
Plain data objects (no class/enum lock-in) separating all three Injective chain identifiers explicitly:

```ts
export type NetworkConfig = {
  readonly name: string
  readonly chainId: string           // e.g. 'injective-1'
  readonly ethereumChainId: number   // legacy EIP-712 chain ID: 1 (mainnet) / 11155111 (testnet)
  readonly evmChainId: number        // Injective EVM chain ID: 1776 (mainnet) / 1439 (testnet)
  readonly endpoints: {
    readonly grpc: string            // chain gRPC-web
    readonly indexer: string         // indexer gRPC-web
    readonly web3Gateway?: string    // fee delegation & prepareTxPrerequisites
    readonly rest?: string           // optional LCD fallback
    readonly ws?: string             // optional WebSocket endpoint
  }
}
```

Presets `mainnet`, `testnet`, and `devnet` ship out of the box, paired with `forkNetwork(base, overrides)` for custom RPCs, private nodes, or localnets. An optional endpoint that is `null` in the overrides is removed instead of inherited.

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

- Built-in reconnect with jittered backoff, heartbeat/liveness detection, abort-signal support, and properly forwarded `meta` headers (avoiding legacy `StreamV2` metadata bugs). Orderbooks buffer only the latest book by default. Abstracts gRPC-web server-streaming and WebSockets behind one consumer interface.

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
  signTypedData(payload: InjectiveTypedData): Promise<`0x${string}`>
}

export type DigestSigner = {
  readonly type: 'digest'
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signDigest(digest: Uint8Array): Promise<Uint8Array>
}

export type Signer = CosmosDirectSigner | CosmosAminoSigner | Eip712Signer | DigestSigner
```

### Subpath Adapters & Injective EIP-712 Handling
- **`@injectivelabs/client/viem` (`fromViem`):** Structurally accepts a viem `WalletClient` or `LocalAccount` (works seamlessly with wagmi's `getWalletClient()` / `useWalletClient()`). Resolves the active address from `walletClient.account` first, falling back to `getAddresses()`. Translates wallet rejections into `UserRejectedError`.
- **`@injectivelabs/client/cosmos` (`fromOfflineSigner`):** Structurally accepts CosmJS / Keplr / Leap `OfflineDirectSigner` or `OfflineAminoSigner`.
- **`@injectivelabs/client/local` (`fromPrivateKey`):** Pure `@noble/curves` + `@noble/hashes` signer supporting `cosmos-direct` (default for chain & `x/feegrant`), `eip712`, and `digest`.
- **`@injectivelabs/client/legacy-wallet` (`fromWalletStrategy`):** Bridges existing `@injectivelabs/wallet-core` `BaseWalletStrategy` instances for incremental app migration. `address` pins an account that the app has already listed, which hardware wallets need because each `getAddresses()` call of theirs returns the next page. An unknown wallet needs an explicit `type`.
- **Explicit `EIP712Domain`:** Injective's V1 and V2 EIP-712 domains define `salt: "0"` typed as `string` (and V1 defines `verifyingContract: "cosmos"` as `string`). Every `InjectiveTypedData` payload explicitly includes `types.EIP712Domain` so viem/wagmi produce exact matching signatures.
- **Default EIP-712 V2 & Pubkey Recovery:** EVM signers default to `SIGN_MODE_EIP712_V2`. When `getPubKey` is omitted, the client recovers the compressed secp256k1 pubkey from the EIP-712 signature and caches it internally per signer/address.

---

## 7. Transaction Pipeline, Fee Modes & Sequence Management

### Unified Pipeline
Every write executes:

```text
build EncodedMsg[]
  → [optional authz MsgExec wrap (when autosign active & eligible)]
  → [simulate / resolve gas & dynamic base fee]
  → reserve (accountNumber, sequence) via SequenceManager
  → sign (Direct / Amino / EIP-712 V2 / Digest)
  → broadcast (no auto-retry after transmission)
  → commit sequence on CheckTx acceptance
  → [optional wait for block inclusion]
```

### Four Supported Fee / Broadcast Modes
Configured as a client default and overridable per call:

| Mode | Behavior |
|---|---|
| `direct` | Standard single-signer broadcast to chain gRPC; signer pays gas in INJ. |
| `feeGrant` | Single-signer broadcast with `fee.granter` set (`x/feegrant`). Supports either an explicit `granter` address or automatic web3-gateway provisioning via `prepareTxPrerequisites` (with optional `fallbackToDelegation`). |
| `feeDelegation` | Web3-gateway co-signing (2-signer Cosmos co-sign or EVM gateway prepare → sign → broadcast). What the gateway prepared is compared to the request before the user signs it. |
| `feePayer` | Caller supplies an external fee-payer address with either a `coSign(context)` hook or a `feePayerSignature` made in advance (which also needs fixed gas and timeout height). |

### Confirmation Semantics
- Default (`confirm: 'included'`): resolves with full `TxReceipt` after block inclusion.
- Fast path (`confirm: 'broadcast'`): resolves immediately on mempool acceptance (CheckTx) with `{ txHash, waitForInclusion() }`, enabling rapid-fire pipelined trading.
- Broadcasts never auto-retry after transmission. From then on `send`, `multiSend` and `broadcastRaw` raise an `AmbiguousBroadcastError` carrying `txHash` when known, for a lost response as well as for a failure or timeout while waiting for the block. `waitForTx` and `waitForInclusion()` keep `TimeoutError` / `GrpcTransportError`, because repeating a wait is safe.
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
   - `autosign.revoke({ sessionAddress? })` — submits on-chain `MsgRevoke` explicitly, kept separate from `autosign.clearLocalKey()`. Takes back every live grant of the session, also those that are no longer configured, and the configured ones of other grantees. With a `sessionAddress` it works without the local key. Authorizations of an unknown type are left alone, because they don't tell their message type: use `authz.revoke` for those. The standalone `prepareRevokes` builds the messages for a list of grants.
   - Supports both `GenericAuthorization` and scoped `ContractExecutionCompatAuthz`.
4. **Execution Safety:**
   - Creates an **immutable local `cosmos-direct` signer** per session (works natively with `x/feegrant`, no mutable shared strategy or key-blanking lease).
   - Derives `MsgExec` wrapping eligibility **strictly from active on-chain grants** (eliminating client-side allowlist drift).
   - Ineligible messages follow an explicit `onIneligible: 'fallback' | 'throw'` policy (default `'fallback'` to the primary signer). So does a vault that can't be read; failed requests are thrown either way.
   - The `feePayer` fee mode is rejected in the options, because it signs for the primary wallet.
   - Cached grants are only used again when no other transaction started or ended since they were fetched.
   - All autosign transactions share the client's `SequenceManager`.

---

## 9. Error Model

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
- **Paired error unions & runtime guards:** Every public action exports a deduplicated error type union and a same-named guard via `makeErrorGuard(...)`:

```ts
export type FetchBalanceError = TimeoutError | ValidationError | GrpcTransportError
export const FetchBalanceError = makeErrorGuard(TimeoutError, ValidationError, GrpcTransportError)
```

- Every class has a literal `name`, so unions narrow with a `switch` and guards don't collapse to `never`. The writes share `TxWriteError` (`src/tx/errors.ts`).

- `packages/exceptions` (65 KB legacy error catalog) is excluded from core.

---

## 10. Monorepo Integration & Phased Rollout

### Workspace & CI Integration
- `packages/client` sits automatically inside pnpm's `packages/*` workspace glob and Turborepo pipeline.
- Keep `"private": true` in `packages/client/package.json` until v1 is ready for npm release and npm OIDC trusted publishing is configured for `@injectivelabs/client` (prevents unintended publishes via `.github/workflows/publish.yaml`).
- Wire `packages/client` aliases into `vitest.config.ts`, add client build/test/bundle-size checks to `.github/workflows/ci.yaml`, and add the root `AGENTS.md` pointer to `packages/client/AGENTS.md`.
- Existing workspace packages remain 100% untouched.

### Delivery Slices

| Slice | Scope | Exit Criteria |
|---|---|---|
| **Slice 1: Foundation + Proof** | Scaffolding, `tsdown.config.ts`, Vitest/CI/bundle-size wiring, `createBaseClient`, immutable `.extend()`, `withSigner()`, `NetworkConfig` + `forkNetwork`, shared gRPC-web `RpcTransport`, `Paginated<T>`, `InjectiveClientError` + `makeErrorGuard`, `SequenceManager`, signers (`./viem`, `./cosmos`, `./local`), unified tx pipeline (all 4 fee modes), `bank` + `tx` scopes | End-to-end tests passing (unit + live/mocked integration), `type-check` & `lint` green, single-query & single-write bundle budgets met |
| **Slice 2: Core Chain + Autosign** | `authz`, `feegrant`, `staking`, `wasm` scopes; `@injectivelabs/client/autosign` extension (v1-compatible HKDF derivation verified against `true-current` test vectors, `memoryVault`, `indexedDbVault`, grant diff/setup/renew/revoke, grant-derived `MsgExec` routing) | All chain scopes + autosign unit/integration tests passing, byte-identical v1 key derivation proof |
| **Slice 3: Trading, Streams & Bridge** | `spot`, `derivatives`, `portfolio` scopes (human-readable defaults, internal `WeakMap` metadata cache + tick-mismatch auto-refetch, raw/explicit-market bypass, default subaccount `0`), unified async-iterable `Subscription<T>` streams, batteries-included `createClient`, `./legacy-wallet` (`fromWalletStrategy`) bridge | Full v1 scope coverage, stream reconnect/metadata tests, full-client ≤ 195 KB gzip budget met, ready for incremental adoption in `true-current` |
