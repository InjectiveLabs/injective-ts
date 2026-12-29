import { SignerError } from '../errors/index.js'
import { privyToAccount } from '../accounts/privy.js'
import { normalizeAddress } from '../encoding/address.js'
import { assertAccount } from '../signers/assertAccount.js'
import { localAccountConnector } from './localAccountConnector.js'
import type { Hex } from '../types/index.js'
import type { Eip1193Provider } from '../accounts/types.js'
import type { LocalAccountConnector } from './localAccountConnector.js'

/** An embedded wallet, such as one of `useWallets()`. */
export type PrivyWallet = {
  readonly address: string
  getEthereumProvider(): Promise<Eip1193Provider>
}

export type PrivyConnectorOptions = {
  /** The wallet of whoever is signed in, or `undefined`. */
  readonly getWallet: () => Promise<PrivyWallet | undefined>
}

/**
 * A wagmi connector for the embedded wallet of Privy. The app signs in before it
 * connects, and restores the session of Privy before it calls `reconnect`.
 *
 * @example
 * ```ts
 * const connector = privy({ getWallet: async () => embeddedWallet })
 * ```
 */
export const privy = ({
  getWallet,
}: PrivyConnectorOptions): LocalAccountConnector => {
  const requireWallet = async (): Promise<PrivyWallet> => {
    const wallet = await getWallet()

    if (!wallet) {
      throw new SignerError('Nobody is signed in to Privy')
    }

    return wallet
  }

  return localAccountConnector({
    id: 'privy',
    name: 'Privy',
    selectAccount: async () => {
      const { address } = await requireWallet()

      return { address: address as Hex }
    },
    isAvailable: async ({ address }) => {
      const wallet = await getWallet()

      return (
        wallet !== undefined &&
        normalizeAddress(wallet.address) === normalizeAddress(address)
      )
    },
    toAccount: (account) =>
      privyToAccount(account, async () => {
        const wallet = await requireWallet()

        assertAccount(account.address, wallet.address)

        return wallet.getEthereumProvider()
      }),
  })
}
