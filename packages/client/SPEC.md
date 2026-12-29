# `@injectivelabs/client` — Architecture & Design Specification

The agreed design of `@injectivelabs/client`, a tree-shakeable, ESM-only TypeScript SDK for Injective. This is Iteration 1: the wallet and transaction layer. The rules for working in the package are in [AGENTS.md](./AGENTS.md).

---

## 1. Goals & Non-Goals

### Goals

- **A complete wallet and transaction layer for apps:** everything an app signs, simulates and broadcasts goes through this package. An app such as `true-current` can drop `MsgBroadcaster` and `PrivateKey` of `sdk-ts`, and then `@injectivelabs/wallet-*`, while it keeps building messages with the `Msg*` classes.
- **Composable `client.scope.method` API:** scoped namespaces with immutable `.extend(...)` composition and compile-time read/write safety. Domain scopes can be added later the way third parties add theirs.
- **Loosely coupled signers:** EVM (`viem`/wagmi), Cosmos (`OfflineSigner`), local private keys, and custom, MPC or HSM signers, without runtime peer dependencies.
- **Every way to pay for a transaction:** `direct`, `feeGrant`, `feeDelegation` and `feePayer`, with built-in sequence management, and one-click trading through `./autosign`.
- **Coexistence, then retirement:** the package lives next to the existing ones without changing them, and has no runtime dependency on `sdk-ts` or `wallet-*`, so that those can be retired.

### Non-Goals (Iteration 1)

- No domain scopes for tokens, trading or contracts. Apps send `sdk-ts` `Msg*` instances, or encode generated messages with `encodeProtoMsg`.
- No streaming. The transport is unary.
- No decimal, tick size or rounding math. Amounts in messages are in the units of the chain.
- No CommonJS output, and no Node.js polyfills (Fetch and Web Crypto, for modern browsers, Node 20+, Bun, Deno and Cloudflare Workers).
- No iEVM JSON-RPC wrapper: use `viem` against the Injective EVM chain IDs `1776` / `1439`.
- No ethers `signTypedData` wrapper, because ethers rejects Injective's non-standard EIP-712 domains.
- No OFAC or compliance checks in the broadcast paths.
- No wallet connection layer: no discovery, connect modal, account store or reconnect. The caller picks the library (wagmi, a Cosmos kit, its own code) and passes a signer. `./wagmi` only has connectors for wallets that wagmi lacks.
- No public hooks into the transaction pipeline. Only `autosign` routes transactions. Checks, analytics and notifications wrap the calls, or use `onStatus`. `onTxRecovery` only observes.
- No automatic switching between fee modes other than `fallbackToDelegation`.
- No sequence coordination between browser tabs. A clash costs one resync, and a wallet may prompt twice.

---

## 2. Package Topology, Build & Dependencies

One ESM-only workspace package with strict internal layers. Dependencies point one way:

```text
types + errors → encoding + transport → signers + tx → extension → actions → autosign
                                                                  actions → client
```

`accounts` → `wagmi` stand on their own next to it, and only share `errors` and `encoding`. `encoding` never does I/O.

### Subpath Exports

All exports provide the `import` and `types` conditions only:

| Subpath            | Contents                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                | `createClient`, `createBaseClient`, `mainnet`, `testnet`, `devnet`, `forkNetwork`, core types & errors                                                      |
| `./actions`        | The scopes to `.extend(...)` with: `tx`, `signer`, `authz`                                                                                                  |
| `./actions/tx`     | `simulate`, `send`, `sendPrepared`, `broadcastRaw`, `fetchTx`, `waitForTx`, `fetchAccount` + the `tx` scope                                                 |
| `./actions/signer` | `getAddress`, `signMessage`, `signTypedData` + the `signer` scope                                                                                           |
| `./actions/authz`  | `listGrants`, `listGranterGrants`, `listGranteeGrants`, `grant`, `revoke`, `exec` and their `prepare*` twins + the `authz` scope                            |
| `./autosign`       | `autosign(...)` extension, `deriveAutosignKey`, `memoryVault`, `indexedDbVault`, `diffGrants`, `prepareRevokes`                                             |
| `./extension`      | `defineExtension`, `encodeProtoMsg`, `validateInput`, `invalid`, `createAddressSchema` and the context types                                                |
| `./encoding`       | `fromSdkMsg`, `isSdkMsg`, `inj1` / `0x` address conversion, Direct / EIP-712 / Amino encoders                                                               |
| `./viem`           | `fromViem(walletClientOrAccount)`, also for wagmi's `getWalletClient` / `useWalletClient`                                                                   |
| `./cosmos`         | `fromOfflineSigner(signer)` for Keplr, Leap and CosmJS                                                                                                      |
| `./local`          | `fromPrivateKey(hexOrBytes)` as `cosmos-direct`, `eip712` or `digest`                                                                                       |
| `./legacy-wallet`  | `fromWalletStrategy(strategy, { type?, address?, eip712Version?, ethereumChainId? })`, a migration bridge for `wallet-*` apps, removed once no app needs it |
| `./accounts`       | `ledgerToAccount`, `trezorToAccount`, `privyToAccount`, account readers and derivation paths                                                                |
| `./wagmi`          | `ledger`, `trezor`, `privy`, `localAccountConnector`, `createAccountProvider`                                                                               |

### Dependencies

- `@protobuf-ts/*`, and the `@injectivelabs/*-proto-ts-v2` packages in the exact versions of `sdk-ts`, which prevents duplicate copies of the protos. Their code is used as generated.
- `valibot` for input validation; `@noble/curves`, `@noble/hashes` and `@scure/base` for cryptography and bech32.
- None on `sdk-ts`, `wallet-*`, `exceptions`, `utils`, `networks`, `axios`, `rxjs`, `cosmjs`, `ethers` or `bignumber.js`.
- **Optional peers:** `viem` (`^2`), imported at runtime by `./accounts` and `./wagmi` only, and `@wagmi/core` (`^3`), imported by `./wagmi` for types only. Every other entry, `./viem` included, stays structural. Vendor libraries (Ledger, Trezor, Privy) are neither: the app installs them and passes instances in, which are typed structurally.

### Build & Bundling

- The build targets `platform: 'neutral'`, and fails if it would bundle a dependency that is not declared.
- `pnpm --filter @injectivelabs/client size` is a smoke check on `dist`: every entry of `exports` has to resolve, bundle for the browser and share the error classes, and an extension with public imports only (`scripts/dist-consumer`) has to work. It logs sizes and has no limits for them.

---

## 3. Client & Composition Model

### `createBaseClient` vs `createClient`

```ts
// No scopes attached, for the smallest bundle
const base = createBaseClient({
  network: mainnet,
  signer: fromViem(walletClient), // optional; omitted => read-only client
  feeMode: { type: 'direct' },    // default fee mode
  fetch: customFetch,             // optional
  headers: { ... },               // optional static/dynamic headers
  onTxRecovery: (event) => {},    // optional, see "Recovery Diagnostics"
})

// Selective composition
const minimal = base.extend(tx()).extend(signer())
await minimal.tx.send(msgs)

// With tx, signer and authz
const client = createClient({ network: mainnet })
```

### Immutable `.extend()` & `withSigner()` Replay

- `.extend(extension)` returns a **new shallow-copied client** without mutating the original.
- Accidental property/namespace collisions throw synchronously at extend time. There is no override, and an extension can't add methods to the namespace of another.
- Internal handles (transports, sequence manager, extension registry, internal caches) live behind private symbols or module-scoped `WeakMap`s so they can never collide with scope names. `client.network` is public.
- Every registered extension is recorded on the client. Calling `client.withSigner(signer)` returns a new signing client with **all previously registered extensions replayed** in order against the upgraded client.
- Extensions declare distinct read-only and signing method sets: write methods are omitted from the type of a read-only client, so calling `readOnlyClient.tx.send(...)` is a compile-time error.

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
- **The context is a client context**, so every standalone action accepts it: `send(context, msgs)`, `listGrants(context, …)`.
- **`state` is created once** when the extension is first attached, and shared with every client made from that one, including through `withSigner`. `read` and `write` can run several times, so they must not have side effects or hold state of their own. State of an account must be keyed by its address.
- **A custom `url` never receives the `headers` of the client**, which may hold credentials. It uses the client's `fetch`, retries and deadline, and the headers of the call.
- **`encodeProtoMsg`** builds an `EncodedMsg` from a generated `protobuf-ts` message type. EIP-712 V2 comes from its proto JSON (`useProtoFieldName`, `emitDefaultValues`), Amino from `aminoType`, and both can be replaced (`toProtoJson`, `toAmino`) for messages with `Any`, decimals, durations or timestamps. Empty `bytes` are `null`, as the chain writes them. Bytes that the chain writes as the JSON of a contract, such as the `msg` of `MsgExecuteContract`, can't be told from the type and need both overrides. The CosmWasm messages with a `msg` are refused with a `ValidationError` without them. V1 is refused unless the caller passes `eip712V1FieldTypes`.
- **A write takes `IncludedTxOptions`** (root), waits for inclusion and resolves with a `TxReceipt`. A write that also offers `confirm: 'broadcast'` is generic over `StrictTxOptions<Options>` (root) instead, whose TSDoc has the example.
- **`TxResult<Options>`** (root) is `BroadcastHandle` with `confirm: 'broadcast'`, `TxReceipt` without, and either for options that are not known. `send` returns it for generic options, so a write that forwards them keeps that precision.
- **A message without the encoding that the signer needs** is rejected with a `ValidationError` before any request, and the error of a `MsgExec` names the inner message.
- **`validateInput(schema, input)`** accepts any synchronous [Standard Schema](https://standardschema.dev) (Valibot, Zod, …) and throws the same `ValidationError` as the built-in actions, which use it too.
- **Exported from the root for error unions:** `TxWriteError`, next to `makeErrorGuard`.
- **The transaction router stays private.** `autosign` attaches it through an internal symbol. A second router throws at extend time, because scopes attached before and after it would route differently.
- **Proof that the API is enough:** every scope and extension is attached with `defineExtension`, and `scripts/dist-consumer` runs one that only uses public imports against `dist`. The standalone actions behind the built-in scopes use internals, as does `autosign` (router).
- **Not in the toolkit yet:** building a `Paginated`. Third parties return their own async iterables until someone needs it.

### Standalone Actions & Scopes

Every operation is a standalone function that takes a minimal structural context, and a scope binds it:

```ts
import { listGranterGrants } from '@injectivelabs/client/actions/authz'

const grants = listGranterGrants(base, { granter: 'inj1...' })
const sameGrants = client.authz.listGranterGrants({ granter: 'inj1...' })
```

- **`list*`** returns `Paginated<T>` (`AsyncIterable<Page<T>>` with `.firstPage()` and `.from(cursor)`). Cursors are opaque and hide the pagination keys of the chain.
- **`fetch*`** returns one item, or a bounded collection.
- **`prepare*`** builds an `EncodedMsg` without signing or sending it. Only this twin of a write takes the sender (`granter`, `grantee`); the write sends from the signer.
- **Other verbs** (`send`, `grant`, `revoke`, `exec`) sign and broadcast.

---

## 4. Messages

The chain executes the messages of a transaction atomically. `tx.send`, `tx.simulate`, `authz.exec` and the `msgs` of `autosign` take a `MsgInput` or a list of them:

```ts
import { MsgSend } from '@injectivelabs/sdk-ts'

const send = MsgSend.fromJSON({ srcInjectiveAddress, dstInjectiveAddress, amount })
const grant = await client.authz.prepareGrant({ grantee, authorization })

const estimate = await client.tx.simulate([send, grant])
const receipt = await client.tx.send([send, grant], {
  onStatus: (event) => console.log(event.stage), // 'signing' | 'broadcast' | 'included'
})
```

`MsgInput` is `EncodedMsg | SdkMsgLike`:

- **`EncodedMsg`** is the only form inside the package: a `typeUrl`, its bytes, and optional serializers and EIP-712 V1 metadata. It comes from `prepare*`, `encodeProtoMsg` or `fromSdkMsg`.
- **`SdkMsgLike`** is the shape of the `Msg*` classes of `sdk-ts`, matched structurally, so there is no dependency on them. Only `toBinary()` and `toDirectSign()` are required. The JSON methods return `object`, because the interfaces of the generated classes are not assignable to a `Record`. `validateMsgBatch` turns them into `EncodedMsg`s with `fromSdkMsg` at every public boundary, and keeps all fields of those that already are.

| Sign mode  | `EncodedMsg`               | From an `sdk-ts` message                                          |
| ---------- | -------------------------- | ----------------------------------------------------------------- |
| Direct     | `typeUrl`, `value`         | `toDirectSign().type`, `toBinary()`                               |
| Amino      | `toAmino`                  | `toAmino()`                                                       |
| EIP-712 V2 | `toProtoJson`              | `toEip712V2()`, else `toWeb3Gw()` or `toWeb3()`, with its `@type` |
| EIP-712 V1 | `toEip712`, else `toAmino` | `toEip712()`, with the types of `toEip712Types()`                 |

- **Serializers are lazy:** only the one of the sign mode in use runs. A message whose `toAmino()` throws can still be sent with Direct, or inside a `MsgExec` of a session.
- **Amino and V1 differ:** the chain derives the V1 values in its own format, so `toEip712` is separate from `toAmino`, which Cosmos wallets sign. A message with `toEip712` needs no `toAmino` for V1, and one whose `toAmino()` throws can still be signed with V1. The V1 types come from `toEip712Types`, or else are inferred from the value and `eip712V1FieldTypes`, which names the types that the JSON can't tell.
- **V1 is refused** with a `ValidationError` for a message with an `eip712V1UnsupportedReason`, which `fromSdkMsg` sets when its class has `eip712V1Supported = false`.
- **Failures** of a serializer are `ValidationError`s with the `cause`. The encoding that the signer needs is tried before any request.

**Numbers:** coins are strings in base units; account numbers, sequences, gas and heights are `bigint`. **Validation** happens at the public boundaries with Valibot, for the whole batch and the options, before any request.

---

## 5. Networking & Transport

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

---

## 6. Signer Architecture

### Discriminated Structural `Signer` Union

Zero runtime peer dependencies on any wallet library. Every signer carries an explicit `type` tag:

```ts
export type CosmosDirectSigner = {
  readonly type: 'cosmos-direct'
  getAddress?(): Promise<string> // when known without asking the wallet
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signDirect(address: string, signDoc: SignDocBytes): Promise<DirectSignResult>
}

export type CosmosAminoSigner = {
  readonly type: 'cosmos-amino'
  getAddress?(): Promise<string> // when known without asking the wallet
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signAmino(address: string, signDoc: StdSignDoc): Promise<AminoSignResult>
}

export type Eip712Signer = {
  readonly type: 'eip712'
  readonly eip712Version?: 'v2' | 'v1' // default: 'v2'
  getAddress(): Promise<`0x${string}`>
  getPubKey?(): Promise<Uint8Array | undefined>
  getChainId?(): Promise<number | undefined>
  /** Such as a key held by the app: the client then uses `evmChainId` without asking for the chain. */
  readonly signsForAnyChain?: boolean
  signTypedData(payload: TypedData): Promise<`0x${string}`>
  signMessage?(message: string | Uint8Array): Promise<`0x${string}`> // EIP-191
}

export type DigestSigner = {
  readonly type: 'digest'
  getAddress?(): Promise<string> // when known without asking the wallet
  getAccount(): Promise<{ readonly address: string; readonly pubKey: Uint8Array }>
  signDigest(digest: Uint8Array): Promise<Uint8Array>
}

export type Signer = CosmosDirectSigner | CosmosAminoSigner | Eip712Signer | DigestSigner
```

Both Cosmos signers may also have `signArbitrary(chainId, address, data)` (ADR-36, base64). `TypedData` is `InjectiveTypedData` widened to any EIP-712 domain and message, with an optional `types.EIP712Domain`. The client always passes it to the signer.

### Adapters & EIP-712

- **`@injectivelabs/client/viem` (`fromViem`):** Structurally accepts a viem `WalletClient` or `LocalAccount` (works seamlessly with wagmi's `getWalletClient()` / `useWalletClient()`). Resolves the active address from `walletClient.account` first, falling back to `getAddresses()`. Translates wallet rejections into `UserRejectedError`.
- **`@injectivelabs/client/cosmos` (`fromOfflineSigner`):** Structurally accepts CosmJS / Keplr / Leap `OfflineDirectSigner` or `OfflineAminoSigner`.
- **`@injectivelabs/client/local` (`fromPrivateKey`):** A key held by the app, as `cosmos-direct` (default, works with `x/feegrant`), `eip712` or `digest`.
- **`@injectivelabs/client/legacy-wallet` (`fromWalletStrategy`):** Bridges existing `@injectivelabs/wallet-core` `BaseWalletStrategy` instances for incremental app migration. `address` pins an account that the app has already listed, which hardware wallets need because each `getAddresses()` call of theirs returns the next page. An unknown wallet needs an explicit `type`.
- **Explicit `EIP712Domain` in transactions:** Injective's V1 and V2 EIP-712 domains define `salt: "0"` typed as `string` (and V1 defines `verifyingContract: "cosmos"` as `string`). Every `InjectiveTypedData` payload explicitly includes `types.EIP712Domain` so viem/wagmi produce exact matching signatures.
- **Default EIP-712 V2 & Pubkey Recovery:** EVM signers default to `SIGN_MODE_EIP712_V2`. When `getPubKey` is omitted or has no key, the client recovers the compressed secp256k1 pubkey from the EIP-712 signature and caches it internally per signer/address.

### Lazy Signers

```ts
const signer = createLazySigner({
  type: 'eip712', // or 'cosmos-direct' | 'cosmos-amino' | 'digest'
  address: '0x...', // of the last visit, as inj1 or 0x
  resolve: async () => fromViem(await getWalletClient(config)),
})
```

`createLazySigner` (in the root export) is for an account that is known before its wallet is connected, as after a reload.

- **What works without the wallet:** `getAddress()` answers with `address`. That is all that a stored autosign session needs of the primary signer, so `warmUp()`, `status()`, `getSessionSigner()`, transactions of the session, and `sendPrepared` with `signWith: 'session'` never call `resolve`.
- **`resolve` runs for every request to the wallet.** Neither its result nor its failure is kept, so an unlocked wallet, a replugged device or another chain counts from the next request on. One transaction can call it several times (chain, key, signature), so the app should make it cheap once connected.
- **Checked each time, before the request:** `type` and `eip712Version` (default `v2`), where a difference is a `SignerError`, and the account, where it is an `AccountMismatchError`. For Cosmos and digest signers the account is that of `getAccount()`, not of the optional `getAddress()`, which may be a pinned one.
- **Optional methods:** whether the resolved signer has them isn't known in advance. `signMessage` and `signArbitrary` always exist and throw a `SignerError` when it has none. `getPubKey` and `getChainId` then resolve with `undefined`, which counts as omitted: the key is recovered, and the chain is `ethereumChainId`.
- **`signsForAnyChain`** has to be passed for a resolved signer that has it, since the client reads it without resolving. There is no `getChainId` then, so only set it for chain-independent signers (setting it for an injected wallet skips the `WrongChainError` check).

### Signing What Is Not a Transaction

```ts
const { address, signature } = await client.signer.signMessage({ message: 'Sign in' })
const { signature } = await client.signer.signTypedData(typedData, { signWith: 'session' })
```

- `signMessage` resolves with `{ type: 'eip191' | 'adr36', address, signature, pubKey }`: EIP-191 for `eip712` and `digest` signers, ADR-36 for Cosmos signers. An ADR-36 signature is verified with `pubKey` over the sign document. Wallets hash it with keccak256 or SHA-256, both are accepted, and a backend has to try both. Another account is an `AccountMismatchError`, and anything else a `SignerError`, such as the `personal_sign` or raw signatures of some legacy strategies. `signTypedData` resolves with `{ address, signature }`, and throws a `ValidationError` for Cosmos signers, which can't sign it.
- **`types.EIP712Domain` is optional** in `signTypedData`, as in viem. When omitted, it is derived from the fields that `domain` has, in the standard order and with the standard types (`name`, `version`, `chainId` as `uint256`, `verifyingContract` as `address`, `salt` as `bytes32`), and is part of both what the wallet signs and what is verified. One that is given is used as it is, so a non-standard domain such as Injective's own has to spell it out.
- `signWith` defaults to `wallet` here, unlike in transactions, because a signature of the session has another address. `session` needs a local session key, not its grants.
- With `signWith: 'session'`, a message is always signed with EIP-191, even though the session signs transactions as `cosmos-direct`.
- Payload formats of a product (such as logins) belong to the app.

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

| Mode            | Behavior                                                                                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `direct`        | Standard single-signer broadcast to chain gRPC; signer pays gas in INJ.                                                                                                                                                                |
| `feeGrant`      | Single-signer broadcast with `fee.granter` set (`x/feegrant`). Supports either an explicit `granter` address or automatic web3-gateway provisioning, both with an optional `fallbackToDelegation`. Not for EIP-712 signers, see below. |
| `feeDelegation` | Web3-gateway co-signing (2-signer Cosmos co-sign or EVM gateway prepare → sign → broadcast). What the gateway prepared must equal the request, see below.                                                                              |
| `feePayer`      | Caller supplies an external fee-payer address with either a `coSign(context)` hook or a `feePayerSignature` made in advance (which also needs fixed gas and timeout height).                                                           |

### Transaction Options

- `signWith?: 'session' | 'wallet'` on every write. By default, autosign routes what it can and `onIneligible` decides about the rest. `wallet` always uses the primary wallet, with the fee mode of the client. `session` never falls back: it throws what `onIneligible: 'throw'` does, so that an app can tell what needs a setup (`AutosignNotReadyError`) from what isn't allowed (`AutosignIneligibleError`), and a `ValidationError` on a client without autosign.
- `timeoutBlocks?: number` is relative to the latest block and defaults to 60. It excludes `timeoutHeight`.
- **Contract failures are `ChainError`s.** The simulation runs first, and one that the chain executed and rejected is a `ChainError` with the `rawLog`. `code` and `codespace` come from the `google.rpc.ErrorInfo` in `grpc-status-details-bin`, an exposed header that browsers can read, and any code means that the chain rejected it, in a message or before. Nodes without these details only tell by the text that a message failed, and `code` and `codespace` stay empty. Everything else about a failed simulation remains a `TransportError`.
- **Raw bytes in a log.** The chain writes addresses as raw bytes into some logs, e.g. when it rejects a fee grant, and those are rarely valid UTF-8. The answers that report on a transaction (`BroadcastTx`, `GetTx`, the broadcasts of the gateway, and the status details) are therefore read with `U+FFFD` in place of such bytes, so that `code` and `codespace` are never lost. It is an option of each of these calls, so it also works with a transport of the app. Everything else is still decoded strictly, above all what gets signed or compared before signing.
- **A full mempool** (`sdk` code 20) is a `MempoolFullError`, a subclass of `ChainError`. It is never retried automatically.

### Prepared Transactions

`tx.sendPrepared({ txBytes, feePayerSignature?, accountNumber? }, options?)` signs and sends a `TxRaw` whose body and auth info a backend made final, e.g. an RFQ gateway or a gas sponsor. `broadcastRaw` is for what is signed completely already.

- **Signers:** only `cosmos-direct`. EIP-712 and Amino wallets would sign something else than the given bytes. The wallet signs by default, and `signWith: 'session'` uses the local key of autosign, without looking at its grants. The app never gets the direct signer of the session: `getSessionSigner()` has no `signDirect`.
- **Checked before the signer is asked:** the bytes decode, and they name one signer, or with a `feePayerSignature` two and a `fee.payer`. A public key of the first signer has to be the one that signs. Anything else is a `ValidationError`. The messages are not checked: that is up to the caller.
- **Sequence:** it is fixed in the bytes, so nothing is ever signed or sent again, not even after a sequence mismatch: ask the backend for a new transaction. The account lock and the `SequenceManager` are those of every other write. An accepted transaction moves the sequence on, and a `SequenceMismatchError` or an `AmbiguousBroadcastError` has the next write ask the chain.
- **`accountNumber`** saves the request for the account.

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
- **Only automatic grants** have this lifecycle. With an explicit `granter`, the gateway isn't asked for one and nothing is cached. A rejection of its allowance is never a `FeeGrantError`: it is thrown as it is, a `ChainError` or, from a simulation without codes, a `GrpcTransportError`. With `fallbackToDelegation`, a network without a fee delegation gateway is a `ValidationError` before anything is simulated or signed.
- **Hidden:** revisions, blockers, validity and cache times are not public. The granter only shows in `onTxRecovery`.

**`FeeGrantError`** has a `reason`: `unavailable`, `accountNotFound`, `notCovered`, `spent` or `rejected`. With `fallbackToDelegation: true`, each of them sends with `feeDelegation` instead. So does the rejection of an explicit `granter`, and nothing else that fails:

- Before anything is signed (provisioning of an automatic grant, and simulation), this applies to every signer.
- After a rejection at CheckTx, it applies to the session key only, because another signer would be asked twice. **This is one of the two cases in which a transaction is sent again after transmission**, the other being the sequence resync. It is safe: the node definitively rejected the first one, which therefore never used its sequence. It never happens after an `AmbiguousBroadcastError`.
- The second attempt starts after the account lock is released, since delegation also locks the fee payer. Both attempts share one resync.
- An abort or a failed request after such a rejection never hides it: the `FeeGrantError`, the `ChainError` of an explicit `granter`, or the `SequenceMismatchError` is thrown.

### Recovery Diagnostics

`onTxRecovery` is an option of the client, for logs and metrics. It reports the two cases above in which the pipeline goes on by itself, right before it does, for the wallet and for `autosign` sessions:

| `type`             | When                                                                                            | Fields                                  |
| ------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| `sequenceResync`   | CheckTx or the fee-delegation gateway rejected the sequence, and the submission is retried once | `address`, `expectedSequence?`, `error` |
| `feeGrantFallback` | `fallbackToDelegation` takes over, `beforeSign` or, for a session after CheckTx, `afterSign`    | `stage`, `granter?`, `error`            |

- **Nothing is reported** when the error is thrown instead: without `fallbackToDelegation`, after the one resync, or when aborted. Sequences corrected during a simulation aren't reported either, because nothing was sent.
- **`granter`** is absent when an automatic grant fails before signing.
- **`address`** is the signer when the node's answer doesn't tell it apart from the fee payer.
- What the callback throws is ignored, as with `onStatus`. The stages of `onStatus` stay `signing`, `broadcast` and `included`: a retry emits `signing` again.

### Confirmation Semantics

- Default (`confirm: 'included'`): resolves with full `TxReceipt` after block inclusion.
- Fast path (`confirm: 'broadcast'`): resolves immediately on mempool acceptance (CheckTx) with `{ txHash, waitForInclusion() }`, so that transactions can be pipelined.
- Broadcasts never auto-retry after transmission, except for the two definite rejections described in this section. From then on every write raises an `AmbiguousBroadcastError` carrying `txHash` when known, for a lost response as well as for a failure or timeout while waiting for the block. `waitForTx` and `waitForInclusion()` keep `TimeoutError` / `GrpcTransportError`, because repeating a wait is safe.
- Waiting polls through transient failures and stops only when aborted or when the node denies the request. A transaction that the node already has in its mempool (`sdk` code 19) counts as accepted.

### Built-In `SequenceManager`

- Enabled by default per `(network, address)`, injectable or opt-out for multi-process bots with external sequencers.
- Clients with the default transport share it by `(chainId, endpoints.grpc)`; a custom transport has its own.
- Tracks `accountNumber` and `sequence` as `bigint` with a 10s freshness window, deduplicates initial account fetches, and never regresses sequence backwards.
- Per-account mutex locks **only `reserve → sign → submit (CheckTx)`**, releasing as soon as the node accepts the tx into the mempool. The timeout height is resolved inside of it, aborting leaves the line, and requests time out after 30 seconds by default.
- On a confirmed pre-CheckTx sequence mismatch error, invalidates the reservation, fetches fresh chain state, and retries **at most once**.

---

## 8. Autosign / One-Click Trading (`@injectivelabs/client/autosign`)

An optional extension, `client.extend(autosign({ grants, ... }))`: a session key on the device that may send what the primary wallet granted it. `true-current` can move to it without its users losing their sessions.

### Capabilities

1. **Key Derivation:**
   - **v1 (default, byte-compatible with `true-current`):** Primary wallet signs `"${product} session key v1 | ${network} | ${injectiveAddress}"` (Cosmos `signArbitrary` or EVM EIP-712 with configurable domain), then HKDF-SHA256 with the signature bytes as input key material, `salt = SHA256(payload)` and `info = "${payload}:deterministic autosign key v1:${index}"`, iterating `index` over `0..9` until a valid secp256k1 scalar is produced.
     - `network` is part of both the signed payload and the vault key. It defaults to the `name` of the client's `NetworkConfig` and can be set with `autosign({ network })`, because `true-current` signs its own network names (e.g. `internal`, `testnetSentry`): an app that has to keep existing session keys passes the same string. So it does with `product` and `domainName`, which default to `injective` and `Injective`.
   - **v2 (opt-in):** Primary wallet signs `"${product} session key v2 | ${chainId} | ${origin} | ${injectiveAddress}"`, so that the key also depends on the Cosmos chain id and on the origin. The origin is what the app says it is: it separates keys and is shown to the user, but it does not stop another site from asking for the same text. The EIP-712 domain is only `{ name, version: '2' }`, without a `chainId`, so that wallets sign it whatever chain they are connected to.
   - **Ephemeral (opt-in):** Random in-memory or vaulted keypair for apps that do not want deterministic re-derivation.
   - A key is only derived from a signature of the expected account: the signer of the EIP-712 data is recovered, and the account of a Cosmos wallet is checked again after it signed. Anything else is a `SignerError`.
2. **Pluggable `KeyVault`:**
   - Small async storage contract (`get`, `set`, `delete`, `clear`) keyed by `(product, network, primaryAddress)`.
   - `memoryVault()` is the default, and forgets the key with the page or the process. `indexedDbVault()` keeps it in the browser, encrypted with AES-GCM and a non-extractable `CryptoKey`: apps that want a session to survive a reload pass it.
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
  msgs: async ({ granter }) => [
    await client.authz.prepareGrant({
      granter,
      grantee: contract,
      authorization: { type: 'generic', msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend' },
    }),
  ],
})

await client.autosign.warmUp()

const session = await client.autosign.getSessionSigner()
const signature = await session.signMessage(`Sign in: ${nonce}`)
```

- **Extra messages:** `setup()`, `grant()` and `renew()` take `msgs`, a list or a function of `{ granter, sessionAddress }` that runs once the key exists. They are sent with the missing grants in one transaction of the primary wallet, also when no grant is missing. `tx` is absent only when there is nothing to send at all. A list is checked before the wallet is asked for anything, and the result of a function once it ran. A `setup()` with `msgs` doesn't share the run of another call, which would drop them: it waits for that one and then starts its own.
- **Extra messages of a revocation:** `revoke()` takes `msgs` in the same form, for what the session may do apart from its grants. They follow the `MsgRevoke`s in one transaction of the primary wallet, and are sent also when no grant is left. When they can't be made, nothing is sent. The function gets the `sessionAddress` of the request, or else that of the local key. With neither, it is an `AutosignNotReadyError` that asks for the `sessionAddress`, before anything is sent.

```ts
await client.autosign.revoke(undefined, {
  msgs: async ({ granter }) => [
    await client.authz.prepareRevoke({
      granter,
      grantee: contract,
      msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
    }),
  ],
})
```

- **Fees of a setup:** an automatic fee grant never covers it. Without `fallbackToDelegation` it is a `FeeGrantError` (`notCovered`), before the wallet is asked for a key when that is certain by then: the key will be new (`ephemeral`), or the list in `msgs` has a message that grants never cover. Otherwise the key is derived first, since the grants may still be live, with nothing to send.
- **`warmUp(options?): Promise<void>`:** fetches everything that the next transaction of the session needs (session key, authz grants, fee grant, account, height, gas price) as described in section 7. Calls at the same time share one run. It has no timer: the app decides when to call it, e.g. when a form opens and before a click. It throws a `WarmUpError` for the app to ignore or report, and a failed warm-up leaves the caches as they were and never blocks a transaction. A gas price that can't be fetched doesn't fail it, since a transaction does without it too. A warm transaction takes two requests before the wait for inclusion (simulate and broadcast), and one with a fixed `gas.limit`. A cold one takes five.
- **`getSessionSigner(): Promise<SessionSigner>`:** `{ address, evmAddress, pubKey, signMessage, signTypedData }`, for backends that accept signatures of the session. It throws an `AutosignNotReadyError` without a local key, and so does a signer that was obtained before `clearLocalKey()`. It never exposes the private key. This prevents leaking the key, not misusing it: whoever has the object can sign anything as the session.
- **Simulations** leave no unfinished send in the grant cache.

---

## 9. Ledger, Trezor and Privy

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
- **Privy** signs typed data as such, unless its service refuses Injective's domain. In that case the hash is signed with `secp256k1_sign` (see section 11), also when Privy signed the typed data of another domain than it was given. A rejection never gets there. Transactions are always signed as a hash, for any chain. Login, session and creation of wallets stay in the app.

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

## 10. Error Model

- All thrown errors inherit from `InjectiveClientError` with standard ES `ErrorOptions` (`{ cause }`) and structured fields (`code`, `codespace`, `txHash`, `status`).
- Core error classes:
  - `ValidationError` (Valibot input failure, carries flattened issue paths)
  - `SignerError` & `UserRejectedError`
  - `TransportError` (`HttpTransportError`, `GrpcTransportError`, `TimeoutError`)
  - `ChainError` (on-chain CheckTx/DeliverTx failure with raw `codespace`, `code`, `rawLog`, `txHash`)
  - `SequenceMismatchError`
  - `UnexpectedResponseError` (the server answered with something the client does not support, e.g. a module account)
  - `AmbiguousBroadcastError` (the tx was sent, but its outcome is unknown; carries `txHash`; not a `TransportError`)
  - `AutosignError` (`AutosignNotReadyError`, `AutosignIneligibleError`, `AutosignVaultError`)
  - `AccountMismatchError` & `WrongChainError` (both `SignerError`s), `MempoolFullError` (a `ChainError`)
  - `FeeGrantError` (with a `reason`)
- **Paired error unions & runtime guards:** Every public action exports a deduplicated error type union and a same-named guard via `makeErrorGuard(...)`:

```ts
export type ListGrantsError = TimeoutError | ValidationError | GrpcTransportError | UnexpectedResponseError
export const ListGrantsError = makeErrorGuard(TimeoutError, ValidationError, GrpcTransportError, UnexpectedResponseError)
```

- Every class has a literal `name`, so unions narrow with a `switch` and guards don't collapse to `never`. The writes share `TxWriteError` (`src/tx/errors.ts`), which includes `FeeGrantError`.

---

## 11. Integration & Open Facts

- `"private": true` stays in `package.json` until v1 is ready for npm and trusted publishing is configured, because `.github/workflows/publish.yaml` would publish it otherwise.
- Until v1, apps in other repositories use a local link. It links `dist`, so run `build:watch` next to the app. The linked package resolves its own `viem` and `@wagmi/core`: apps that use `./accounts` or `./wagmi` should dedupe both in their bundler.
- TypeScript consumers need `skipLibCheck`, because the declarations of `core-proto-ts-v2` have errors. The fix belongs to the proto generator.

These facts are not confirmed yet, so don't rely on them:

| Fact                                                                                                                       | If it is otherwise               |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| The gateway's fee grants in production: two message types, 24 hours, 0.0352 INJ, reused down to 4.4M gas (from its source) | Adjust the list of message types |
| Privy's `eth_signTypedData_v4` accepts Injective's domain. A comment in the legacy package says that it may not            | The hash is signed, as it is now |
| Trezor signs on a real device. Only mocks were used so far                                                                 | Fix `./accounts`                 |
