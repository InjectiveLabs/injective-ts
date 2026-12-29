import { hexToNumber, numberToHex, SwitchChainError } from 'viem'
import { SignerError } from '../errors/index.js'
import {
  createAccountClient,
  createAccountProvider,
} from './createAccountProvider.js'
import type { CreateConnectorFn } from '@wagmi/core'
import type { Chain, Transport, LocalAccount } from 'viem'
import type { StoredAccount } from '../accounts/types.js'
import type { AccountProvider } from './createAccountProvider.js'

/** A wallet that signs through a viem account in the app. */
export type LocalAccountSource = {
  /** Unique among the connectors, and the same after a reload. */
  readonly id: string
  readonly name: string
  readonly icon?: string
  /** Lets the user choose, when they connect. */
  selectAccount(): Promise<StoredAccount>
  /** Must not touch the device: it also runs on a reload. */
  toAccount(account: StoredAccount): LocalAccount
  /** Whether it can still be used after a reload. By default, it always can. */
  isAvailable?(account: StoredAccount): Promise<boolean>
}

type StoredConnection = StoredAccount & {
  readonly chainId: number
}

type Connection = {
  readonly stored: StoredAccount
  readonly account: LocalAccount
  readonly provider: AccountProvider
}

type StorageItems = Record<string, StoredConnection>

/** The provider is `undefined` when there is no account to restore. */
export type LocalAccountConnector = CreateConnectorFn<
  AccountProvider | undefined,
  Record<string, unknown>,
  StorageItems
>

/**
 * Makes a wagmi connector of a wallet that signs through a viem account. After a
 * reload, it restores the account from the storage of wagmi.
 *
 * @example
 * ```ts
 * const custom = localAccountConnector({
 *   id: 'custom',
 *   name: 'Custom',
 *   selectAccount: async () => ({ address: await chooseAddress() }),
 *   toAccount: ({ address }) => toAccount({ address, ...signingMethods }),
 * })
 * const config = createConfig({ chains, transports, connectors: [custom] })
 * ```
 */
export const localAccountConnector =
  (source: LocalAccountSource): LocalAccountConnector =>
  ({ chains, emitter, storage, transports: wagmiTransports }) => {
    const storageKey = `${source.id}.account`
    const transports = wagmiTransports as Record<number, Transport> | undefined
    let connection: Connection | undefined

    const findChain = (chainId: number): Chain => {
      const chain = chains.find(({ id }) => id === chainId)

      if (!chain) {
        throw new SwitchChainError(
          new Error(`The chain ${chainId} is not configured`),
        )
      }

      return chain
    }

    const requireConnection = (): Connection => {
      if (!connection) {
        throw new SignerError(`${source.name} is not connected`)
      }

      return connection
    }

    const readChainId = async ({ provider }: Connection): Promise<number> =>
      hexToNumber(await provider.request({ method: 'eth_chainId' }))

    const switchTo = ({ provider }: Connection, chainId: number) =>
      provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: numberToHex(chainId) }],
      })

    const store = async (current: Connection): Promise<void> => {
      await storage?.setItem(storageKey, {
        ...current.stored,
        chainId: await readChainId(current),
      })
    }

    const open = (stored: StoredAccount, chainId: number): Connection => {
      const account = source.toAccount(stored)
      const provider = createAccountProvider({
        chains,
        account,
        chainId,
        transports,
      })
      const opened = { stored, account, provider }

      provider.on('chainChanged', async (chain) => {
        if (connection === opened) {
          emitter.emit('change', { chainId: hexToNumber(chain) })
          await store(opened)
        }
      })

      return opened
    }

    const restore = async (): Promise<Connection | undefined> => {
      if (connection) {
        return connection
      }

      const item = await storage?.getItem(storageKey)

      if (!item) {
        return undefined
      }

      const { chainId, ...stored } = item

      if (source.isAvailable && !(await source.isAvailable(stored))) {
        return undefined
      }

      const isConfigured = chains.some(({ id }) => id === chainId)

      connection ??= open(stored, isConfigured ? chainId : chains[0].id)

      return connection
    }

    const select = async (chainId = chains[0].id): Promise<Connection> => {
      const { id } = findChain(chainId)
      const { address, publicKey, path } = await source.selectAccount()

      connection = open(
        {
          address,
          ...(publicKey && { publicKey }),
          ...(path && { path }),
        },
        id,
      )

      return connection
    }

    const reconnect = async (chainId?: number): Promise<Connection> => {
      const restored = await restore()

      if (!restored) {
        throw new SignerError(`${source.name} has no account to restore`)
      }

      if (chainId !== undefined) {
        await switchTo(restored, chainId)
      }

      return restored
    }

    return {
      id: source.id,
      name: source.name,
      type: 'localAccount',
      ...(source.icon && { icon: source.icon }),
      connect: async ({ chainId, isReconnecting, withCapabilities } = {}) => {
        const connected = isReconnecting
          ? await reconnect(chainId)
          : await select(chainId)
        const { address } = connected.account

        await store(connected)

        return {
          chainId: await readChainId(connected),
          accounts: (withCapabilities
            ? [{ address, capabilities: {} }]
            : [address]) as never,
        }
      },
      disconnect: async () => {
        connection = undefined
        await storage?.removeItem(storageKey)
      },
      getAccounts: async () => [requireConnection().account.address],
      getChainId: async () => readChainId(requireConnection()),
      getProvider: async () => (await restore())?.provider,
      getClient: async ({ chainId } = {}) => {
        const current = requireConnection()

        return createAccountClient({
          transports,
          account: current.account,
          chain: findChain(chainId ?? (await readChainId(current))),
        })
      },
      isAuthorized: async () => (await restore()) !== undefined,
      switchChain: async ({ chainId }) => {
        const chain = findChain(chainId)

        await switchTo(requireConnection(), chainId)

        return chain
      },
      // Only browser wallets report these: here, the connector is the source.
      onChainChanged: () => {},
      onAccountsChanged: () => {},
      onDisconnect: () => {},
    }
  }
