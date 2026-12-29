# `@injectivelabs/client`

- Read `SPEC.md` before changing a public contract, the tx pipeline, a fee mode, key derivation, or signature checks: it holds the reasons and the chain and gateway quirks behind them.
- Read `ACCOUNTS_CHECKLIST.md` when touching `accounts/` or `wagmi/`: the specs mock the devices, so list which of its steps a person has to rerun.

## Scope

- This package is the wallet and transaction layer: signing, the tx pipeline, `authz`, `autosign`, hardware and embedded accounts, encoding, and the extension toolkit. Build product features as extensions outside it.
- Transport is unary gRPC-web. Callers own subscriptions, wallet discovery, connect UI, and connection state.
- Keep `"private": true` until v1, and leave the other workspace packages untouched.

## Dependencies

- Encode with the exact-pinned `*-proto-ts-v2` packages. Keep `@injectivelabs/sdk-ts` and `@injectivelabs/wallet-*` out of the runtime dependencies: this package replaces them.
- Accept `sdk-ts` `Msg*` instances structurally. `validateMsgBatch` adapts them through `fromSdkMsg` (`./encoding`), so call it wherever a caller passes messages. Its serializers stay lazy: many messages throw for a sign mode that is not in use.
- `./legacy-wallet` is a duck-typed migration bridge. Put new wallet support in `accounts/` and `wagmi/`.
- Import `viem` at runtime from `./accounts` and `./wagmi` only, and `@wagmi/core` as types only. Apps pass in vendor SDKs, which are typed structurally.
- Dependencies point one way: `types` + `errors` → `encoding` + `transport` → `signers` + `tx` → `extension` → `actions` → `autosign` / `client`.
- Core runs on Fetch and Web Crypto alone, without Node APIs.

## API

- `list*` returns `Paginated<T>`, `fetch*` a direct result, `prepare*` an `EncodedMsg` to batch. Other verbs sign and broadcast.
- Write an operation once as `action(context, request, options?)`, and bind it in the `extension.ts` of its scope. Update both signatures and their TSDoc together.
- `read` and `write` of an extension rerun on `withSigner`: keep them free of side effects, and what must survive in `state`, keyed by address.
- Validate at the public boundary with Valibot through `validateInput`, the whole batch and the options before any I/O. Pass every field of an `EncodedMsg` on, including its EIP-712 V1 metadata.
- Take token amounts as base-unit strings and leave decimals and rounding to the caller. Use `bigint` for gas, sequences, account numbers, and heights.

## Signing and transactions

- Signers are immutable. A pinned `address` that the wallet no longer answers with is an `AccountMismatchError` before anything is signed.
- Recover or verify the signer of every signature, also when the public key is known.
- EIP-712 defaults to V2; V1 is opt-in. Injective's domains are non-standard (`salt` is a `string`), so our payloads always spell out `types.EIP712Domain`. `signTypedData` derives a standard one when the caller omits it.
- Send every write through the one pipeline in `tx/`. Hold the account lock for `reserve → sign → CheckTx` only.
- Never resend after transmission, except once after a definite CheckTx rejection: a sequence resync, or a session's `fallbackToDelegation`. An unknown outcome is an `AmbiguousBroadcastError` with the `txHash`.
- Reject `feeGrant` for EIP-712 signers: the chain ignores the granter there, and the user pays.
- Compare what the fee delegation gateway prepared with the request before the user signs it.

## Autosign

- Sessions sign as `cosmos-direct`, because `x/feegrant` has no effect on EIP-712.
- Keep v1 derivation and the vault format byte-identical to `true-current`, or its users lose their session keys. An app that migrates passes its own `product`, `network`, and `domainName`.
- The vault defaults to `memoryVault()`, which forgets the key on reload. Browser apps pass `indexedDbVault()`.
- Derive what to wrap in `MsgExec` from the live on-chain grants, never from a list in code.
- Only `deriveKey()` and `setup()` may ask the wallet for a key. Replace a stored key only after an `AutosignVaultError` with `isCorrupt`.

## Errors

- Throw a typed subclass of `InjectiveClientError` (`src/errors/`) with its `cause`. An action that gains a call that can throw also gains its errors in the exported `...Error` union and guard.

## Verify

- Run `pnpm --filter @injectivelabs/client <script>` for `type-check`, `lint`, `test`, `build`, then `size`, which needs a fresh `build`: it bundles and imports every export.
