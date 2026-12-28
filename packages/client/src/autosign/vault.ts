import { toSessionAddress } from './derivation.js'
import { AutosignVaultError } from '../errors/index.js'
import { normalizeAddress } from '../encoding/address.js'
import type { AutosignVaultErrorOptions } from '../errors/index.js'

export type AutosignVaultKey = {
  readonly product: string
  readonly network: string
  /** The `inj1` address of the primary wallet. */
  readonly primaryAddress: string
}

export type AutosignVaultEntry = {
  /** The `inj1` address of the primary wallet. */
  readonly primaryAddress: string
  /** The `inj1` address of the session key. */
  readonly sessionAddress: string
  readonly privateKey: Uint8Array
  /** In milliseconds since the epoch. */
  readonly createdAt: number
  /** In milliseconds since the epoch. */
  readonly updatedAt: number
}

/** Where session keys are kept. Implement it to store them elsewhere. */
export type KeyVault = {
  /**
   * Throws when the entry can't be read, instead of resolving with nothing: that
   * would have a new key replace it. An `AutosignVaultError` with `isCorrupt`
   * allows to replace the entry with a key that is derived again.
   */
  get(key: AutosignVaultKey): Promise<AutosignVaultEntry | undefined>
  /** Replaces the entry, if there is one, and keeps its `createdAt`. */
  set(
    key: AutosignVaultKey,
    entry: Omit<AutosignVaultEntry, 'createdAt' | 'updatedAt'>,
  ): Promise<void>
  delete(key: AutosignVaultKey): Promise<void>
  /** Deletes every entry, whatever its product and network. */
  clear(): Promise<void>
}

export type IndexedDbVaultOptions = {
  /** Defaults to `injective-autosign`. */
  readonly dbName?: string
  /** Defaults to `keys`. */
  readonly storeName?: string
  /** Defaults to the global one. */
  readonly indexedDB?: IDBFactory
  /** Defaults to the global one. */
  readonly crypto?: Crypto
}

type StoredKey = {
  readonly storageKey: string
  readonly version: number
  readonly injectiveAddress: string
  readonly address: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly iv: Uint8Array<ArrayBuffer>
  readonly ciphertext: ArrayBuffer
  readonly wrappingKey: CryptoKey
}

const DB_VERSION = 1
const RECORD_VERSION = 1
const IV_LENGTH = 12
const CIPHER = 'AES-GCM'

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'unknown error'

const redactVaultError = (
  message: string,
  { isCorrupt }: Pick<AutosignVaultErrorOptions, 'isCorrupt'> = {},
): AutosignVaultError => new AutosignVaultError(message, { isCorrupt })

export const accessVault = async <T>(
  failure: string,
  access: () => Promise<T>,
  options?: Pick<AutosignVaultErrorOptions, 'isCorrupt'>,
): Promise<T> => {
  try {
    return await access()
  } catch (error) {
    throw error instanceof AutosignVaultError
      ? error
      : redactVaultError(`${failure} (${errorName(error)})`, options)
  }
}

const toStorageKey = ({
  product,
  network,
  primaryAddress,
}: AutosignVaultKey): string =>
  `${product}:${network}:autosign:v1:${primaryAddress.toLowerCase()}`

/**
 * Keeps session keys in memory, until the page or the process ends.
 *
 * @example
 * ```ts
 * const extension = autosign({ grants, vault: memoryVault() })
 * ```
 */
export const memoryVault = (): KeyVault => {
  const entries = new Map<string, AutosignVaultEntry>()

  return {
    get: async (key) => {
      const entry = entries.get(toStorageKey(key))

      return entry && { ...entry, privateKey: entry.privateKey.slice() }
    },
    set: async (key, { privateKey, primaryAddress, sessionAddress }) => {
      const storageKey = toStorageKey(key)
      const now = Date.now()

      entries.set(storageKey, {
        primaryAddress,
        sessionAddress,
        updatedAt: now,
        privateKey: privateKey.slice(),
        createdAt: entries.get(storageKey)?.createdAt ?? now,
      })
    },
    delete: async (key) => {
      entries.delete(toStorageKey(key))
    },
    clear: async () => entries.clear(),
  }
}

/**
 * Keeps session keys in the browser, encrypted with a key that scripts can use
 * but not read. It is safe to create it where there is no IndexedDB, but not to
 * use it.
 *
 * @example
 * ```ts
 * const extension = autosign({ grants, vault: indexedDbVault() })
 * ```
 */
export const indexedDbVault = (
  options: IndexedDbVaultOptions = {},
): KeyVault => {
  const {
    storeName = 'keys',
    dbName = 'injective-autosign',
    crypto: customCrypto,
    indexedDB: customIndexedDb,
  } = options

  const getCrypto = (): Crypto => customCrypto ?? globalThis.crypto

  const openDatabase = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const factory = customIndexedDb ?? globalThis.indexedDB
      const request = factory.open(dbName, DB_VERSION)

      request.onupgradeneeded = () => {
        const { result: database } = request

        if (!database.objectStoreNames.contains(storeName)) {
          database.createObjectStore(storeName, { keyPath: 'storageKey' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })

  const transact = async <T>(
    mode: IDBTransactionMode,
    operate: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const database = await openDatabase()

    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(storeName, mode)
        const request = operate(transaction.objectStore(storeName))

        transaction.oncomplete = () => resolve(request.result)
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    } finally {
      database.close()
    }
  }

  const findRecord = (storageKey: string): Promise<StoredKey | undefined> =>
    transact<StoredKey | undefined>('readonly', (store) =>
      store.get(storageKey),
    )

  const decodeRecord = async (
    subtle: SubtleCrypto,
    { iv, address, createdAt, updatedAt, ciphertext, wrappingKey }: StoredKey,
    primaryAddress: string,
  ): Promise<AutosignVaultEntry> => {
    const privateKey = new Uint8Array(
      await subtle.decrypt({ iv, name: CIPHER }, wrappingKey, ciphertext),
    )
    const sessionAddress = toSessionAddress(privateKey)
    const storedAddress = normalizeAddress(address)

    // True Current stores the address of the primary wallet here instead.
    if (storedAddress !== sessionAddress && storedAddress !== primaryAddress) {
      throw new AutosignVaultError(
        'The stored session key does not match its address',
        { isCorrupt: true },
      )
    }

    return { createdAt, updatedAt, privateKey, primaryAddress, sessionAddress }
  }

  return {
    get: (key) =>
      accessVault('The session key could not be read', async () => {
        const primaryAddress = normalizeAddress(key.primaryAddress)
        const record = await findRecord(toStorageKey(key))

        if (!record) {
          return undefined
        }

        const { subtle } = getCrypto()

        if (!subtle) {
          throw new AutosignVaultError('There is no Web Crypto to decrypt with')
        }

        return accessVault(
          'The stored session key is corrupt',
          () => decodeRecord(subtle, record, primaryAddress),
          { isCorrupt: true },
        )
      }),
    set: (key, { privateKey, primaryAddress, sessionAddress }) =>
      accessVault('The session key could not be stored', async () => {
        const { subtle } = getCrypto()
        const storageKey = toStorageKey(key)
        const existing = await findRecord(storageKey)
        const iv = getCrypto().getRandomValues(new Uint8Array(IV_LENGTH))
        const wrappingKey = await subtle.generateKey(
          { name: CIPHER, length: 256 },
          false,
          ['encrypt', 'decrypt'],
        )
        const ciphertext = await subtle.encrypt(
          { iv, name: CIPHER },
          wrappingKey,
          Uint8Array.from(privateKey),
        )
        const now = Date.now()
        const record: StoredKey = {
          iv,
          storageKey,
          ciphertext,
          wrappingKey,
          updatedAt: now,
          version: RECORD_VERSION,
          address: sessionAddress,
          injectiveAddress: primaryAddress,
          createdAt: existing?.createdAt ?? now,
        }

        await transact('readwrite', (store) => store.put(record))
      }),
    delete: (key) =>
      accessVault('The session key could not be deleted', () =>
        transact('readwrite', (store) => store.delete(toStorageKey(key))),
      ),
    clear: () =>
      accessVault('The session keys could not be deleted', () =>
        transact('readwrite', (store) => store.clear()),
      ),
  }
}
