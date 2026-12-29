import type { Hex } from '../types/index.js'

/** What has to be kept of an account to sign with it again after a reload. */
export type StoredAccount = {
  readonly address: Hex
  /** Spares the client a signature request that only reveals the key. */
  readonly publicKey?: Hex
  /** Where a hardware wallet finds the key, such as `44'/60'/0'/0/0`. */
  readonly path?: string
}

/** The part of an EIP-1193 provider that signs. */
export type Eip1193Provider = {
  /** Can't be typed any closer: every library types its own methods. */
  request(args: { method: string; params?: any }): Promise<any>
}
