import { joinSignature } from './signature.js'
import { hexToBytes } from '../encoding/hex.js'
import { askWallet, toSignerError } from './errors.js'
import { createAccount, parsePublicKey } from './createAccount.js'
import { normalizePath, toPathIndexes } from './derivationPaths.js'
import { SignerError, UserRejectedError } from '../errors/index.js'
import type { LocalAccount } from 'viem'
import type { StoredAccount } from './types.js'
import type { SignatureParts } from './signature.js'
import type { JsonTypedData, TypedDataRequest } from './createAccount.js'

const SUCCESS_STATUS = 0x9000
const INVALID_DATA_STATUS = 0x6a80
const SIGN_TYPED_DATA_HASHES = [0xe0, 0x0c, 0x00, 0x00]
const WORD_LENGTH = 32

/** The state of a device action of the Device Management Kit. */
export type LedgerActionState<Output> = {
  /** Such as `pending`, `stopped`, `completed` or `error`. */
  readonly status: string
  readonly output?: Output
  readonly error?: unknown
}

export type LedgerActionObserver<Output> = {
  next(state: LedgerActionState<Output>): void
  error(error: unknown): void
  complete(): void
}

/** What the methods of the Ethereum signer return. */
export type LedgerAction<Output> = {
  readonly observable: {
    subscribe(observer: LedgerActionObserver<Output>): unknown
  }
}

export type LedgerAddress = {
  readonly publicKey: string
}

export type LedgerTypedData = Omit<JsonTypedData, 'domain'> & {
  domain: Omit<JsonTypedData['domain'], 'chainId'> & { chainId?: number }
}

/** The result of `new SignerEthBuilder({ dmk, sessionId }).build()`. */
export type LedgerEthSigner = {
  getAddress(path: string): LedgerAction<LedgerAddress>
  signMessage(path: string, message: Uint8Array): LedgerAction<SignatureParts>
  signTypedData(
    path: string,
    typedData: LedgerTypedData,
  ): LedgerAction<SignatureParts>
  signTransaction(
    path: string,
    transaction: Uint8Array,
  ): LedgerAction<SignatureParts>
}

/** A `DeviceManagementKit`. */
export type LedgerDmk = {
  sendApdu(parameters: { sessionId: string; apdu: Uint8Array }): Promise<{
    readonly statusCode: Uint8Array
    readonly data: Uint8Array
  }>
}

export type LedgerSession = {
  readonly dmk: LedgerDmk
  /** What `dmk.connect` resolves with. */
  readonly sessionId: string
  readonly signer: LedgerEthSigner
}

const run = <Output>({ observable }: LedgerAction<Output>): Promise<Output> =>
  new Promise((resolve, reject) => {
    observable.subscribe({
      error: reject,
      complete: () => reject(new SignerError('The Ledger did not answer')),
      next: ({ error, output, status }) => {
        if (status === 'completed') {
          resolve(output as Output)
        } else if (status === 'error') {
          reject(error)
        } else if (status === 'stopped') {
          reject(new SignerError('The request to the Ledger was stopped'))
        }
      },
    })
  })

const toLedgerTypedData = (data: JsonTypedData): LedgerTypedData => {
  const { chainId, ...domain } = data.domain

  return {
    ...data,
    domain: {
      ...domain,
      ...(chainId !== undefined && { chainId: Number(chainId) }),
    },
  }
}

const buildHashesApdu = (
  path: string,
  domainHash: string,
  messageHash: string,
): Uint8Array => {
  const indexes = toPathIndexes(path)
  const encodedPath = new Uint8Array(1 + indexes.length * 4)
  const view = new DataView(encodedPath.buffer)

  view.setUint8(0, indexes.length)
  indexes.forEach((index, position) => view.setUint32(1 + position * 4, index))

  const data = [
    ...encodedPath,
    ...hexToBytes(domainHash),
    ...hexToBytes(messageHash),
  ]

  return Uint8Array.from([...SIGN_TYPED_DATA_HASHES, data.length, ...data])
}

const readStatus = (statusCode: Uint8Array): number =>
  statusCode.reduce((status, byte) => status * 256 + byte, 0)

/**
 * The library can sign hashes too, but computes them itself, and fails on the
 * domain of Injective.
 */
const signHashes = async (
  { dmk, sessionId }: LedgerSession,
  path: string,
  domainHash: string,
  messageHash: string,
  typedDataError: SignerError,
): Promise<string> => {
  const { data, statusCode } = await dmk
    .sendApdu({
      sessionId,
      apdu: buildHashesApdu(path, domainHash, messageHash),
    })
    .catch(() => {
      throw typedDataError
    })
  const status = readStatus(statusCode)
  const errorCode = status.toString(16)

  if (status === INVALID_DATA_STATUS) {
    throw new SignerError(
      'The Ledger can not show this data. Enable blind signing in the ' +
        'settings of its Ethereum app to sign it',
      { code: errorCode, cause: typedDataError },
    )
  }

  if (status !== SUCCESS_STATUS) {
    const error = toSignerError({ errorCode })

    throw error instanceof UserRejectedError ? error : typedDataError
  }

  const [v = 0, ...rs] = data

  return joinSignature({
    v,
    r: toDigits(rs.slice(0, WORD_LENGTH)),
    s: toDigits(rs.slice(WORD_LENGTH, 2 * WORD_LENGTH)),
  })
}

const toDigits = (bytes: readonly number[]): string =>
  bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')

const signTypedData = async (
  session: LedgerSession,
  path: string,
  { data, domainHash, messageHash }: TypedDataRequest,
): Promise<string> => {
  try {
    return joinSignature(
      await run(session.signer.signTypedData(path, toLedgerTypedData(data))),
    )
  } catch (error) {
    const signerError = toSignerError(error)

    if (signerError instanceof UserRejectedError || !messageHash) {
      throw signerError
    }

    return signHashes(session, path, domainHash, messageHash, signerError)
  }
}

/**
 * Reads the accounts at the paths, in their order. The device doesn't ask the
 * user to confirm them.
 *
 * @example
 * ```ts
 * const page = [0, 1, 2, 3, 4].map(derivationPaths.ledgerLive)
 * const accounts = await readLedgerAccounts(session, page)
 * ```
 *
 * @throws `ValidationError` when a path is invalid.
 * @throws `SignerError` when the device fails.
 */
export const readLedgerAccounts = async (
  { signer }: LedgerSession,
  paths: readonly string[],
): Promise<StoredAccount[]> => {
  const accounts: StoredAccount[] = []

  // One after the other, which is all that a device can do.
  for (const path of paths.map(normalizePath)) {
    const { publicKey } = await askWallet(() => run(signer.getAddress(path)))

    accounts.push({ path, ...parsePublicKey(publicKey) })
  }

  return accounts
}

/**
 * Makes a viem account of a Ledger, through the Device Management Kit and its
 * Ethereum signer. `getSession` is only called to sign.
 *
 * Its methods throw a `UserRejectedError` when the user declines, an
 * `AccountMismatchError` when another device or passphrase signed, and a
 * `SignerError` when it fails for any other reason. Typed data that the device
 * can't show needs blind signing, which is a setting of its Ethereum app.
 *
 * @example
 * ```ts
 * const account = ledgerToAccount(storedAccount, async () => ({
 *   dmk,
 *   sessionId,
 *   signer: new SignerEthBuilder({ dmk, sessionId }).build(),
 * }))
 * const client = createClient({ signer: fromViem(account) })
 * ```
 *
 * @throws `ValidationError` when the stored account is invalid or has no path.
 */
export const ledgerToAccount = (
  account: StoredAccount,
  getSession: () => Promise<LedgerSession>,
): LocalAccount => {
  const path = normalizePath(account.path)

  return createAccount(account, {
    signTypedData: async (request) =>
      signTypedData(await getSession(), path, request),
    signMessage: async (message) => {
      const { signer } = await getSession()

      return joinSignature(
        await run(signer.signMessage(path, hexToBytes(message))),
      )
    },
    signTransaction: async ({ serialized }) => {
      const { signer } = await getSession()

      return joinSignature(
        await run(signer.signTransaction(path, hexToBytes(serialized))),
      )
    },
  })
}
