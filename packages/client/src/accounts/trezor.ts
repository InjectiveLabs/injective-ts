import { numberToHex, getTransactionType } from 'viem'
import { joinSignature } from './signature.js'
import { SignerError } from '../errors/index.js'
import { normalizePath } from './derivationPaths.js'
import { askWallet, createRejection } from './errors.js'
import { createAccount, parsePublicKey } from './createAccount.js'
import type { Hex, LocalAccount, TransactionSerializable } from 'viem'
import type { StoredAccount } from './types.js'
import type { JsonTypedData } from './createAccount.js'

const REJECTED_CODES: readonly unknown[] = [
  'Method_Cancel',
  'Method_Interrupted',
  'Failure_PinCancelled',
  'Failure_ActionCancelled',
  'Method_PermissionsNotGranted',
]

export type TrezorResponse<Payload> = Promise<
  | { readonly success: true; readonly payload: Payload }
  | {
      readonly success: false
      readonly error: { readonly message: string; readonly code?: string }
    }
>

export type TrezorPublicKey = {
  readonly publicKey: string
}

export type TrezorSignature = {
  readonly signature: string
}

export type TrezorTransactionSignature = {
  readonly v: string
  readonly r: string
  readonly s: string
}

type TrezorTransactionFields = {
  to: string | null
  value: string
  nonce: string
  data: string
  chainId: number
  gasLimit: string
}

export type TrezorTransaction =
  | (TrezorTransactionFields & { gasPrice: string })
  | (TrezorTransactionFields & {
      maxFeePerGas: string
      maxPriorityFeePerGas: string
      accessList: { address: string; storageKeys: string[] }[]
    })

/** The default export of `@trezor/connect-web` 10, after its `init`. */
export type TrezorConnectLike = {
  ethereumGetPublicKey(parameters: {
    bundle: { path: string; showOnTrezor: boolean }[]
  }): TrezorResponse<readonly TrezorPublicKey[]>
  ethereumSignMessage(parameters: {
    path: string
    message: string
    hex: boolean
  }): TrezorResponse<TrezorSignature>
  ethereumSignTypedData(parameters: {
    path: string
    data: JsonTypedData
    metamask_v4_compat: boolean
    domain_separator_hash: string
    message_hash?: string
  }): TrezorResponse<TrezorSignature>
  ethereumSignTransaction(parameters: {
    path: string
    transaction: TrezorTransaction
  }): TrezorResponse<TrezorTransactionSignature>
}

const unwrap = async <Payload>(
  response: TrezorResponse<Payload>,
): Promise<Payload> => {
  const result = await response

  if (result.success) {
    return result.payload
  }

  const { code, message } = result.error

  if (REJECTED_CODES.includes(code)) {
    throw createRejection(result.error)
  }

  throw new SignerError(message || 'The request to the Trezor failed', {
    code,
    cause: result.error,
  })
}

const toTrezorPath = (path: string): string => `m/${path}`

/** Connect documents its hashes and messages without the prefix. */
const toDigits = (hex: Hex): string => hex.slice(2)

const toTrezorTransaction = (
  transaction: TransactionSerializable,
): TrezorTransaction => {
  const type = getTransactionType(transaction)
  const { to, gas, data, nonce, value, chainId } = transaction

  if (chainId === undefined) {
    throw new SignerError('A Trezor only signs transactions with a chain id')
  }

  const fields: TrezorTransactionFields = {
    chainId,
    to: to ?? null,
    data: data ?? '0x',
    nonce: numberToHex(nonce ?? 0),
    value: numberToHex(value ?? 0n),
    gasLimit: numberToHex(gas ?? 0n),
  }

  if (type === 'legacy') {
    return { ...fields, gasPrice: numberToHex(transaction.gasPrice ?? 0n) }
  }

  if (type === 'eip1559') {
    return {
      ...fields,
      maxFeePerGas: numberToHex(transaction.maxFeePerGas ?? 0n),
      maxPriorityFeePerGas: numberToHex(transaction.maxPriorityFeePerGas ?? 0n),
      accessList: (transaction.accessList ?? []).map(
        ({ address, storageKeys }) => ({
          address,
          storageKeys: [...storageKeys],
        }),
      ),
    }
  }

  throw new SignerError(`A Trezor can not sign ${type} transactions`)
}

/**
 * Reads the accounts at the paths, in their order. The device doesn't ask the
 * user to confirm them.
 *
 * Trezor support has not been tested on a real device yet.
 *
 * @example
 * ```ts
 * const page = [0, 1, 2, 3, 4].map(derivationPaths.trezorBip32)
 * const accounts = await readTrezorAccounts(TrezorConnect, page)
 * ```
 *
 * @throws `ValidationError` when a path is invalid.
 * @throws `SignerError` when the device fails.
 */
export const readTrezorAccounts = async (
  connect: TrezorConnectLike,
  paths: readonly string[],
): Promise<StoredAccount[]> => {
  const normalized = paths.map(normalizePath)

  if (normalized.length === 0) {
    return []
  }

  const keys = await askWallet(() =>
    unwrap(
      connect.ethereumGetPublicKey({
        bundle: normalized.map((path) => ({
          showOnTrezor: false,
          path: toTrezorPath(path),
        })),
      }),
    ),
  )

  return normalized.map((path, index) => {
    const key = keys[index]

    if (!key) {
      throw new SignerError(`The Trezor returned no account for ${path}`)
    }

    return { path, ...parsePublicKey(key.publicKey) }
  })
}

/**
 * Makes a viem account of a Trezor, through Trezor Connect 10, which the app
 * initializes. It signs legacy and EIP-1559 transactions.
 *
 * Its methods throw a `UserRejectedError` when the user declines, an
 * `AccountMismatchError` when another device or passphrase signed, and a
 * `SignerError` when it fails for any other reason.
 *
 * Trezor support has not been tested on a real device yet.
 *
 * @example
 * ```ts
 * const account = trezorToAccount(storedAccount, TrezorConnect)
 * const client = createClient({ signer: fromViem(account) })
 * ```
 *
 * @throws `ValidationError` when the stored account is invalid or has no path.
 */
export const trezorToAccount = (
  account: StoredAccount,
  connect: TrezorConnectLike,
): LocalAccount => {
  const path = toTrezorPath(normalizePath(account.path))

  return createAccount(account, {
    signMessage: async (message) => {
      const { signature } = await unwrap(
        connect.ethereumSignMessage({
          path,
          hex: true,
          message: toDigits(message),
        }),
      )

      return signature
    },
    signTypedData: async ({ data, domainHash, messageHash }) => {
      const { signature } = await unwrap(
        connect.ethereumSignTypedData({
          path,
          metamask_v4_compat: true,
          data,
          // Model One signs nothing else, and Connect computes another one for
          // the salt of Injective.
          domain_separator_hash: toDigits(domainHash),
          ...(messageHash && { message_hash: toDigits(messageHash) }),
        }),
      )

      return signature
    },
    signTransaction: async ({ transaction }) =>
      joinSignature(
        await unwrap(
          connect.ethereumSignTransaction({
            path,
            transaction: toTrezorTransaction(transaction),
          }),
        ),
      ),
  })
}
