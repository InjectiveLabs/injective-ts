# `@injectivelabs/client` — Agent Guide

Full architecture, TypeScript contracts, subpath map, autosign protocol, and phased slice plan: read `packages/client/SPEC.md` before designing or adding a subsystem.

## Boundaries & Layers

- Build directly on `@protobuf-ts/*` and exact-pinned `@injectivelabs/*-proto-ts-v2` packages. Keep zero runtime dependency on `@injectivelabs/sdk-ts`, `@injectivelabs/wallet-*`, `@injectivelabs/exceptions`, `axios`, `rxjs`, `cosmjs`, `viem`, `ethers`, or `bignumber.js`.
- Preserve one-way internal layers: `types` + `errors` → `encoding` + `transport` → `signers` + `tx` → `actions` / `autosign` → `client`. `autosign` builds on `actions`, never the other way around.
  - `encoding/` owns addresses, decimals, and transaction encoding (Direct, Amino, EIP-712). It never does I/O, and its `index.ts` lists the public exports explicitly.
  - `tx/` owns the pipeline, sequences, and fee modes using the generated proto clients.
  - `errors/` also owns what every reader needs: `decodeResponse` around whatever parses an answer (`UnexpectedResponseError`), and `isNotFound`, which a 404 of the HTTP server is not.
  - `actions/` owns user-input Valibot schemas, workflow orchestration, recovery, and public error unions. `actions/trading/` is internal, not a scope: it owns what `spot`, `derivatives`, and `portfolio` share (market cache, orderbook synchronizer, shared wire order types/schemas), while each scope normalizes its own responses from the generated proto clients.
  - `extension/` is the public toolkit for third parties (`defineExtension`, `encodeProtoMsg`, `validateInput`). Prefer it over internals in new extensions; only `autosign` and `rfq` may reach into the pipeline.
  - `rfq/` and `referral/` are opt-in extensions, never part of `createClient`. They own their endpoints and contracts per `chainId`; keep those out of `NetworkConfig`.
  - `accounts/` and `wagmi/` make viem accounts and wagmi connectors for Ledger, Trezor, and Privy.
  - `client/` composes transports, signers, and extensions.
- All slices of `SPEC.md` are implemented. Its section 13 lists the facts that are still to be checked, so don't rely on those.
- Don't add a wallet connection layer (discovery, modals, account stores, reconnect): callers bring wagmi or their own. Don't add pipeline hooks to the public API either.
- Keep `packages/client/package.json` marked `"private": true` until v1 is ready for npm release. Leave all existing workspace packages untouched.
- Keep wallet-library adapters isolated to their own subpath entry points. `./viem`, `./cosmos`, `./local`, and `./legacy-wallet` have zero runtime peer dependencies. Only `./accounts` and `./wagmi` may import `viem`, an optional peer; `@wagmi/core` is an optional peer for types only. Vendor libraries are passed in by the app and typed structurally, never imported. Core modules must stay runtime-neutral (Fetch + Web Crypto, ESM-only, `platform: 'neutral'`).

## Public API & Naming

- Organize the public surface as `client.<scope>.<method>` (v1 scopes: `bank`, `staking`, `authz`, `feegrant`, `wasm`, `tx`, `signer`, `spot`, `derivatives`, `portfolio`; `autosign`, `rfq`, and `referral` via `.extend(...)`).
- Design from the developer workflow inward. Expose user intent and execution constraints; keep backend boundaries (chain gRPC, indexer gRPC, abacus, web3-gateway) invisible in public APIs and TSDoc.
- Defaults are part of the public contract: make the common path work out of the box (human-readable decimal strings, subaccount index `0`, confirmed inclusion, EIP-712 V2) and offer explicit opt-ins for bot/raw paths. Never default what decides where value goes: `denom` is required in every coin.
- Ask for intent, not for the shape of the message: `multiSend({ outputs: [{ to, coins }] })` sums up its own input. A write sends from the signer, so only its `prepare*` twin takes `from`.
- `request` says what to do; `options` says how (`confirm`, `pollIntervalMs`, `timeout`, `gas`, `feeMode`, …).
- Follow the strict verb contract across every scope:
  - `list*` — returns normalized `Paginated<T>` (`AsyncIterable<Page<T>>` with `firstPage()` and `from(cursor)`). Hide raw Cosmos `PageResponse` keys and indexer offsets behind opaque cursors. If an endpoint cannot normalize to `Paginated<T>`, name it `fetch*`.
  - `fetch*` — returns a single item or bounded direct collection without pagination.
  - `subscribe*` — returns a `Subscription<T>` (`AsyncIterable<T>` with `.close()`).
  - Intent-verb writes (`send`, `placeLimitOrder`, `cancelOrder`, `delegate`, `grant`, `revoke`, `execute`) — build, sign, and broadcast by default.
  - `prepare*` — returns plain `EncodedMsg` (or `EncodedMsg[]`) for atomic batching via `client.tx.send([...])` or simulation via `client.tx.simulate([...])`.
- Keep standalone actions flat: `action(ctx, request, options?)` (or `action(ctx, options?)` when no request exists), where `ctx` is a minimal structural context that `BaseClient` and `Client` both satisfy. Bind them in the `extension.ts` of the scope, which `defineExtension` attaches; update the signatures, types, and TSDoc of both together. Declare overloads with TSDoc on the scope's `...Actions` type itself, the default one first, because editors only show the documentation of the overload that matches. Constrain the options of a generic write with `Options extends StrictTxOptions<Options>`, or misspelled options compile.
- In public TSDoc: omit `import` statements inside `@example` blocks, never name internal backend services, and include `@throws` referencing the function's exported `...Error` union.

## Client Composition & Caching

- Export `createBaseClient(config)` (zero scopes) alongside `createClient(config)` (standard v1 scopes pre-attached) so tree-shaking works from day one.
- `.extend(extension)` takes what `defineExtension` returns. It is immutable: return a new shallow-copied client, throw on accidental namespace/property collision or a second transaction router, and store the extension so `client.withSigner(signer)` replays every registered extension when upgrading a read-only client to a signing client.
- `read` and `write` of an extension can run several times, so keep them free of side effects and put what must survive in `state`, keyed by address when it belongs to an account.
- Never send the client's `headers` to an endpoint that is not one of its network's.
- Gate write methods at compile time so calling a write on a read-only client is a type error until a signer is attached.
- Store internal transport handles and caches behind private symbols or module-scoped `WeakMap`s — never as enumerable top-level client properties that can collide with scope names.
- Keep market/token metadata caching strictly internal (hidden `WeakMap` keyed by client, zero public cache/TTL config knobs). On tick-size or precision mismatch, refresh metadata once and retry locally; allow callers to bypass lookup via an explicit `market` or `skipRounding: true` on an order (`raw: true` is for coins in base units).

## Types & Validation

- Prefer `type` over `interface` (use `interface` only when class implementation or declaration merging requires it).
- Define string-valued sets with `as const` objects + union types + Valibot `v.picklist(...)` (the repo linter forbids TypeScript `enum`).
- Name every shared or public type explicitly; replace indexed-access types (`SomeType['field']`) with named domain types.
- Represent token prices, quantities, and decimal amounts as `string`, and account numbers, sequences, gas, and raw base units as `bigint`.
- Accept developer-friendly primitives (`string`, `bigint`) in request types; validate and narrow/brand at the public action boundary using `valibot` via the shared `validateInput` helper. Validate complete batches and the options (`assertTxOptions`) before performing side effects or any I/O. Lower-level bindings and transports trust validated inputs.
- Colocate single-use request schemas, request types, error unions, and error guards immediately above their action declaration. Promote types upward only when shared across actions or part of the public domain model.

## Signers, Transactions & Autosign

- Model signers as a discriminated structural union (`cosmos-direct` | `cosmos-amino` | `eip712` | `digest`) constructed via explicit subpath adapters — never infer signer kinds with `Function.length` or brittle duck-typing.
- Always pass `types.EIP712Domain` explicitly on every Injective EIP-712 payload (Injective's V1/V2 domains use non-standard `salt: "0"` as `string`, and V1 uses `verifyingContract: "cosmos"` as `string`). Resolve viem addresses from `walletClient.account` before `getAddresses()`, and recover/cache missing EVM pubkeys on first signature.
- Route all writes through the single tx pipeline (`build → [authz wrap] → [simulate/gas] → sign → broadcast → [wait]`), supporting `direct`, `feeGrant`, `feeDelegation`, and `feePayer`.
- Retry reads only; never automatically retry a transaction broadcast after transmission. There are two exceptions, each at most once and only after the node definitively rejected it at CheckTx: the sequence resync, and the switch from a rejected fee grant to delegation for the session key. A full mempool is a typed error, not a retry. Once a transaction is sent, a write never throws a `TransportError`: whatever goes wrong while confirming it becomes an `AmbiguousBroadcastError` with the `txHash`. Only `waitForTx` and `handle.waitForInclusion` keep `TimeoutError` and `GrpcTransportError`.
- Verify what the fee delegation service or the RFQ gateway prepared (chain id, account number, sequence, memo, timeout, gas limit, fee payer, messages, order terms) before the user signs it.
- Reject `feeGrant` for every EIP-712 signer: the chain ignores the granter there, and the user pays.
- Recover the signer of every EIP-712 and EIP-191 signature, and compare it with the expected address, also when the public key is known. Verify ADR-36 signatures with the account's key.
- Scope the per-account `SequenceManager` lock to `reserve → sign → submit (CheckTx)` so pipelined writes do not stall on block inclusion. Perform at most one resync + retry on a confirmed pre-CheckTx sequence mismatch. Everything that expires (the timeout height) is resolved inside the lock for each attempt, and every request in it has a deadline.
- Keep compliance/OFAC filtering out of core broadcast paths.
- A transaction that a server prepared goes through `executePrepared` (`tx/prepared.ts`): take over only what the server may decide, build the rest locally, and compare the bytes instead of single fields.
- In `./rfq`: never switch modes on behalf of the caller, never report a fill from the success of a transaction alone (read the contract's event), and give quote collection and selection no defaults. Changing TP/SL replaces the whole pair.
- In `./autosign`:
  - Keep v1 HKDF-SHA256 derivation (`"${product} session key v1 | ${network} | ${injectiveAddress}"`) byte-identical to `true-current` so existing users retain their session keys.
  - Put no chain in the EIP-712 domain of a derivation: wallets refuse to sign for another chain than theirs. The payload of v2 names it instead.
  - Never replace a stored key because it could not be read. Only an `AutosignVaultError` with `isCorrupt` allows it, and only for a key that is derived the same again.
  - Only `deriveKey()` and `setup()` may ask the wallet for a key. `planGrants()` and `status()` have no side effects.
  - Use an immutable local `cosmos-direct` signer per session (required for `x/feegrant` compatibility).
  - Derive `MsgExec` wrapping eligibility strictly from active on-chain grants, never from a separate hardcoded allowlist.
  - Handle ineligible messages via explicit policy (`onIneligible: 'fallback' | 'throw'`), and keep on-chain `revoke()` distinct from local `clearLocalKey()`.

## Errors

- Throw subclasses of `InjectiveClientError` with standard `{ cause }` and structured metadata (`code`, `codespace`, `txHash`, `status`). Do not return `Result` wrappers.
- Export a flattened, deduplicated `...Error` type union paired with a same-named `makeErrorGuard(...)` runtime guard (`SendError` + `SendError.isError(e)`) for every public action, excluding internal assertion errors.
- Give every error class a literal `name` (a base class lists the names of its subclasses), so that unions narrow. Throw the class that is in the union, never a bare `TransportError`; use `invalid(path, message)` for a `ValidationError`, and `loadModule` around a dynamic `import()`.
- Whenever an action adds a call that can throw, audit and update its `...Error` union and guard.

## Tree-Shaking & Bundle Budgets

- Keep every module `sideEffects: false` and avoid top-level eager evaluation of proto or schema singletons (annotate pure constants where needed).
- Enforce browser ESM esbuild budgets (minified + gzipped) against the official generated protos (tightening further once `protoV2` emits `/*#__PURE__*/`). Budgets include every chunk that the default path loads lazily; only what needs an opt-in, such as fee delegation, is counted separately:
  - `createBaseClient` + single query (`fetchBalance`): ≤ 35 KB
  - `createBaseClient` + single write (`bank.send`) + `fromViem`: ≤ 85 KB
  - Full `createClient`: ≤ 195 KB

## Testing & Verification

- Prefer integration-style tests against real clients and boundaries. Mock only external boundaries or conditions that cannot be produced safely; extract stateful timing/failure policies (like `SequenceManager` or retry/backoff) behind narrow consumer-defined dependency seams for unit tests.
- Never cast partial fake objects to `BaseClient` or `Client` to satisfy an action signature — pass the minimal structural context or build a real client.
- Test async iterables (`Paginated<T>`, `Subscription<T>`) with `for await (...)` wherever practical.
- Before finishing any change in `packages/client`, verify every applicable check passes:
  1. `pnpm --filter @injectivelabs/client build`
  2. `pnpm --filter @injectivelabs/client test` (or root `pnpm test` for affected files)
  3. `pnpm --filter @injectivelabs/client type-check` (includes the specs, unlike the root one), root `pnpm type-check`, and `pnpm lint`
  4. `pnpm --filter @injectivelabs/client size` (bundle budgets, an import of every entry of `exports`, and the extension in `scripts/dist-consumer` against `dist`, after a build; `node scripts/check-bundle-size.mjs --verbose` breaks them down)
- Only a person starts the mainnet runs of `SPEC.md` (`scripts/mainnet`), never CI or an agent on its own. `size` type-checks them.
