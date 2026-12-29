# Checklist for `./accounts` and `./wagmi`

For a person with a real device. The specs only use mocked ones. Run it before a release that touches either entry, and note the date, the browser, and the versions of the vendor packages, the firmware and the Ethereum app.

**Status:** Ledger and Privy have not been run yet. Trezor is untested until QA has run it.

## Before you start

- An app that links the package (`build:watch` next to it), with `ledger`, `trezor` and `privy` from `@injectivelabs/client/wagmi`, the chain of Injective and one other EVM chain. It dedupes `viem` and `@wagmi/core`.
- Accounts with small amounts of INJ, and of the coin of the other chain.
- Ledger: Chrome or Edge, the Ethereum app, blind signing **off**.
- Trezor: Connect 10 with a `manifest`, and Trezor Suite or its web version.
- Privy: an account with an embedded wallet, signed in.

## For each wallet

Do every signature with `eip712Version` `v2`, and step 4 with `v1` as well.

1. **List** (not Privy): read two pages of each kind of `derivationPaths`. The addresses are those that Ledger Live or Trezor Suite shows.
2. **Connect** one of the second page. The app shows its address and chain.
3. **Reload** and `reconnect()`. The account is back, without a prompt, a popup or a request to the device, which may be unplugged. For Privy, wait until its session is restored.
4. **Transaction:** send 0.001 INJ with `client.tx.send` and a `MsgSend` of `@injectivelabs/sdk-ts`. It is in the explorer.
5. **Large batch:** send 20 messages with `client.tx.send`. It is in the explorer.
6. **Typed data of another chain:** sign an ERC-20 permit of the other chain with `client.signer.signTypedData`. It resolves without switching the chain.
7. **Message:** `client.signer.signMessage({ message: 'Größe' })` resolves.
8. **EVM transaction:** send a small amount with `sendTransaction` of wagmi, on Injective and on the other chain.
9. **Reject** steps 4, 6, 7 and 8. Each throws a `UserRejectedError`, or the error of viem around it, and **no second prompt** follows.

## Only for a Ledger

1. With blind signing off, step 4 either shows the fields, or fails with a message that says to enable it. Then enable it: the step works. Note which of the two it was, for `v1` and `v2`.
2. Lock the device, close the Ethereum app, or unplug it before a signature. The error says what is wrong, and the next signature works after it is fixed.
3. Connect a Ledger with another seed, or use another passphrase, and sign: an `AccountMismatchError`.

## Only for a Trezor

1. Run it on a Model One, which only signs hashes, and on a newer model, which shows the fields.
2. Close the window of Trezor instead of rejecting: a `UserRejectedError`.
3. Sign with another passphrase: an `AccountMismatchError`.

## Only for Privy

1. In step 4, look at the requests to Privy. Note whether it accepts the domain of Injective in `eth_signTypedData_v4`, for `v1` and `v2`, or whether `secp256k1_sign` follows. If it does, note how many prompts the user sees, and update section 11 of [SPEC.md](./SPEC.md).
2. Sign out, or switch to another user, and sign: it fails, and a reload doesn't restore the account.
