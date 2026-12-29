import { invalid } from '../errors/index.js'

const HARDENED_OFFSET = 0x80000000
const MASTER_PREFIX = /^m\//
const PATH = /^\d+'?(?:\/\d+'?)*$/

const assertIndex = (index: number): number => {
  if (!Number.isInteger(index) || index < 0 || index >= HARDENED_OFFSET) {
    throw invalid('index', `Invalid account index: ${index}`)
  }

  return index
}

/** The paths at which wallets keep their accounts, by index from 0. */
export const derivationPaths = {
  /** Those of Ledger Live, and the default of a Ledger. */
  ledgerLive: (index: number) => `44'/60'/${assertIndex(index)}'/0/0`,
  /** The legacy ones of Ledger, which MyEtherWallet uses. */
  ledgerMew: (index: number) => `44'/60'/0'/${assertIndex(index)}`,
  trezorBip44: (index: number) => `44'/60'/${assertIndex(index)}'/0/0`,
  /** The default of a Trezor. */
  trezorBip32: (index: number) => `44'/60'/0'/0/${assertIndex(index)}`,
} as const

/** Drops the `m/` that Trezor needs and Ledger refuses. */
export const normalizePath = (path?: string): string => {
  const normalized = path?.replace(MASTER_PREFIX, '')

  if (!normalized || !PATH.test(normalized)) {
    throw invalid('path', `Invalid derivation path: ${path}`)
  }

  return normalized
}

export const toPathIndexes = (path: string): number[] =>
  path
    .split('/')
    .map(
      (segment) =>
        parseInt(segment, 10) + (segment.endsWith("'") ? HARDENED_OFFSET : 0),
    )
