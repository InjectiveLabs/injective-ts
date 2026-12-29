import { it, vi, expect, describe } from 'vitest'
import { fromViem } from '@injectivelabs/client/viem'
import { createClient, UserRejectedError } from '@injectivelabs/client'
import {
  privy,
  ledger,
  trezor,
  createAccountProvider,
} from '@injectivelabs/client/wagmi'
import {
  custom,
  defineChain,
  createWalletClient,
  recoverMessageAddress,
  recoverTypedDataAddress,
} from 'viem'
import {
  connect,
  reconnect,
  getAccount,
  disconnect,
  switchChain,
  createConfig,
  createStorage,
  getWalletClient,
  sendTransaction,
} from '@wagmi/core'
import { catchError } from '../actions/testing.js'
import { encodeTransfer } from '../client/testing.js'
import { PRIMARY, createNode } from '../client/fakeNode.js'
import {
  STORED,
  createPrivy,
  createLedger,
  createTrezor,
  VIEM_ACCOUNT,
  OTHER_ACCOUNT,
  LEDGER_REJECTION,
} from '../accounts/testing.js'
import type { Hex } from 'viem'
import type { CreateConnectorFn } from '@wagmi/core'

const HASH: Hex = `0x${'ab'.repeat(32)}`

const createChain = (id: number) =>
  defineChain({
    id,
    name: `Chain ${id}`,
    rpcUrls: { default: { http: [`https://rpc-${id}.test`] } },
    nativeCurrency: { decimals: 18, name: 'Coin', symbol: 'COIN' },
  })

const injective = createChain(1439)
const arbitrum = createChain(42161)
const chains = [injective, arbitrum] as const

const createRpc = (chainId: number) => {
  const sent: Hex[] = []
  const transport = custom({
    request: async ({ method, params }): Promise<unknown> => {
      switch (method) {
        case 'eth_chainId':
          return `0x${chainId.toString(16)}`
        case 'eth_blockNumber':
          return '0x10'
        case 'eth_getTransactionCount':
          return '0x5'
        case 'eth_sendRawTransaction':
          sent.push(params[0])

          return HASH
        default:
          throw new Error(`Unexpected request: ${method}`)
      }
    },
  })

  return { sent, transport }
}

const createMemoryStorage = () => {
  const items = new Map<string, string>()

  return createStorage({
    storage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    },
  })
}

const loadApp = (
  connector: CreateConnectorFn,
  storage = createMemoryStorage(),
) => {
  const rpcs = {
    [injective.id]: createRpc(injective.id),
    [arbitrum.id]: createRpc(arbitrum.id),
  }
  const config = createConfig({
    chains,
    storage,
    connectors: [connector],
    multiInjectedProviderDiscovery: false,
    transports: {
      [injective.id]: rpcs[injective.id]!.transport,
      [arbitrum.id]: rpcs[arbitrum.id]!.transport,
    },
  })

  return { rpcs, config, storage, connector: config.connectors[0]! }
}

const TRANSACTION = {
  gas: 21_000n,
  value: 1n,
  maxFeePerGas: 10n,
  maxPriorityFeePerGas: 1n,
  to: OTHER_ACCOUNT.address,
} as const

const createLedgerConnector = (
  options?: Parameters<typeof createLedger>[0],
) => {
  const device = createLedger(options)
  const getSession = vi.fn(device.getSession)
  const selectAccount = vi.fn(async () => STORED)

  return {
    ...device,
    getSession,
    selectAccount,
    connector: ledger({ getSession, selectAccount }),
  }
}

const createPrivyConnector = (address: string = VIEM_ACCOUNT.address) => {
  const { provider } = createPrivy()
  const wallet = { address, getEthereumProvider: async () => provider }
  const session: { wallet?: typeof wallet } = { wallet }

  return {
    session,
    connector: privy({ getWallet: async () => session.wallet }),
  }
}

describe('the connectors', () => {
  it.each([
    ['Ledger', () => createLedgerConnector().connector],
    [
      'Trezor',
      () =>
        trezor({
          selectAccount: async () => STORED,
          connect: createTrezor().connect,
        }),
    ],
    ['Privy', () => createPrivyConnector().connector],
  ])('sign for the client with %s, also after a reload', async (_, create) => {
    const node = createNode()
    const { config, storage, connector } = loadApp(create())
    const send = async (current: typeof config) => {
      const wallet = await getWalletClient(current, { chainId: injective.id })

      await createClient({
        ...node.options,
        signer: fromViem(wallet),
      }).tx.send(encodeTransfer({ from: PRIMARY, to: PRIMARY }))
    }

    expect(await connect(config, { connector })).toEqual({
      chainId: injective.id,
      accounts: [VIEM_ACCOUNT.address],
    })
    await send(config)

    const reloaded = loadApp(create(), storage).config

    expect(await reconnect(reloaded)).toHaveLength(1)
    expect(getAccount(reloaded)).toMatchObject({
      status: 'connected',
      address: VIEM_ACCOUNT.address,
    })
    await send(reloaded)

    expect(node.accepted.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      PRIMARY,
    ])
  })

  it('do not touch the device before the first signature', async () => {
    const { config, storage, connector } = loadApp(
      createLedgerConnector().connector,
    )

    await connect(config, { connector })
    await switchChain(config, { chainId: arbitrum.id })

    const { getSession, selectAccount, ...device } = createLedgerConnector()
    const reloaded = loadApp(device.connector, storage).config

    await reconnect(reloaded)

    const wallet = await getWalletClient(reloaded)

    expect(getAccount(reloaded).chainId).toBe(arbitrum.id)
    expect(selectAccount).not.toHaveBeenCalled()
    expect(getSession).not.toHaveBeenCalled()

    await wallet.signMessage({ message: 'Hi' })

    expect(getSession).toHaveBeenCalledOnce()
  })

  it('send EVM transactions on the chain they were asked for', async () => {
    const { rpcs, config, connector } = loadApp(
      createLedgerConnector().connector,
    )

    await connect(config, { connector, chainId: arbitrum.id })
    expect(await sendTransaction(config, TRANSACTION)).toBe(HASH)

    await switchChain(config, { chainId: injective.id })
    expect(getAccount(config).chainId).toBe(injective.id)
    await sendTransaction(config, { ...TRANSACTION, chainId: injective.id })

    for (const chain of chains) {
      expect(rpcs[chain.id]!.sent).toEqual([
        await VIEM_ACCOUNT.signTransaction({
          ...TRANSACTION,
          nonce: 5,
          type: 'eip1559',
          chainId: chain.id,
        }),
      ])
    }
  })

  it('keep the provider until they disconnect', async () => {
    const { config, storage, connector } = loadApp(
      createLedgerConnector().connector,
    )

    await connect(config, { connector })

    const provider = await connector.getProvider()

    await switchChain(config, { chainId: arbitrum.id })
    expect(await connector.getProvider()).toBe(provider)

    await disconnect(config)
    expect(await connector.getProvider()).toBeUndefined()
    await expect(connector.getAccounts()).rejects.toThrow('not connected')

    const reloaded = loadApp(createLedgerConnector().connector, storage).config

    expect(await reconnect(reloaded)).toEqual([])
  })

  it('stay disconnected when the user chooses no account', async () => {
    const { config, connector } = loadApp(
      ledger({
        getSession: createLedger().getSession,
        selectAccount: () => Promise.reject(new Error('Closed')),
      }),
    )

    await expect(connect(config, { connector })).rejects.toThrow('Closed')
    expect(getAccount(config).status).toBe('disconnected')
  })

  it('refuse a chain that is not configured', async () => {
    const { selectAccount, ...device } = createLedgerConnector()
    const { config, connector } = loadApp(device.connector)

    await expect(
      connect(config, { connector, chainId: 5 as never }),
    ).rejects.toMatchObject({ code: 4902 })
    expect(selectAccount).not.toHaveBeenCalled()
  })
})

describe('privy', () => {
  it('only reconnects the account that is signed in', async () => {
    const { config, storage, connector } = loadApp(
      createPrivyConnector().connector,
    )

    await connect(config, { connector })

    const other = createPrivyConnector(OTHER_ACCOUNT.address)
    const signedOut = createPrivyConnector()

    signedOut.session.wallet = undefined

    for (const { connector: reloaded } of [other, signedOut]) {
      expect(await reconnect(loadApp(reloaded, storage).config)).toEqual([])
    }
  })

  it('does not sign once the user signed out', async () => {
    const { session, ...app } = createPrivyConnector()
    const { config, connector } = loadApp(app.connector)

    await connect(config, { connector })

    const wallet = await getWalletClient(config)

    session.wallet = undefined

    await expect(wallet.signMessage({ message: 'Hi' })).rejects.toThrow(
      'Nobody is signed in',
    )
  })
})

describe('createAccountProvider', () => {
  const createProvider = (account = VIEM_ACCOUNT) => {
    const rpc = createRpc(injective.id)
    const provider = createAccountProvider({
      chains,
      account,
      transports: { [injective.id]: rpc.transport },
    })

    return { ...rpc, provider }
  }

  it('signs for libraries that only take a provider', async () => {
    const { sent, provider } = createProvider()
    const accounts: Hex[] = await provider.request({
      method: 'eth_requestAccounts',
    })
    const wallet = createWalletClient({
      chain: injective,
      account: accounts[0]!,
      transport: custom(provider),
    })
    const message = 'Größe'
    const typedData = {
      primaryType: 'Login',
      message: { nonce: 1n },
      domain: { chainId: 42161 },
      types: { Login: [{ name: 'nonce', type: 'uint256' }] },
    } as const

    expect(
      await recoverMessageAddress({
        message,
        signature: await wallet.signMessage({ message }),
      }),
    ).toBe(VIEM_ACCOUNT.address)
    expect(
      await recoverTypedDataAddress({
        ...typedData,
        signature: await wallet.signTypedData(typedData),
      }),
    ).toBe(VIEM_ACCOUNT.address)
    expect(await wallet.sendTransaction(TRANSACTION)).toBe(HASH)
    expect(sent).toEqual([
      await VIEM_ACCOUNT.signTransaction({
        ...TRANSACTION,
        nonce: 5,
        type: 'eip1559',
        chainId: injective.id,
      }),
    ])
  })

  it('only switches to a chain that is configured', async () => {
    const { provider } = createProvider()
    const listener = vi.fn()
    const switchTo = (chainId: string) =>
      provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId }],
      })

    provider.on('chainChanged', listener)

    await switchTo('0xa4b1')
    await switchTo('0xa4b1')
    await expect(switchTo('0x1')).rejects.toMatchObject({ code: 4902 })

    provider.removeListener('chainChanged', listener)
    await switchTo('0x59f')

    expect(listener.mock.calls).toEqual([['0xa4b1']])
    expect(await provider.request({ method: 'eth_chainId' })).toBe('0x59f')
  })

  it.each([
    ['another account', 'personal_sign', ['0x00', OTHER_ACCOUNT.address], 4100],
    ['raw hashes', 'eth_sign', [VIEM_ACCOUNT.address, HASH], 4200],
    [
      'transactions of another chain',
      'eth_sendTransaction',
      [{ chainId: '0x1', from: VIEM_ACCOUNT.address }],
      -32602,
    ],
  ])('does not sign for %s', async (_, method, params, code) => {
    const { provider } = createProvider()

    await expect(provider.request({ method, params })).rejects.toMatchObject({
      code,
    })
  })

  it('reports a rejection the way that wallets do', async () => {
    const { config, connector } = loadApp(
      createLedgerConnector({ error: LEDGER_REJECTION }).connector,
    )

    await connect(config, { connector })

    const provider: any = await connector.getProvider()
    const { address } = VIEM_ACCOUNT

    for (const request of [
      { method: 'personal_sign', params: ['0x00', address] },
      {
        method: 'eth_sendTransaction',
        params: [
          {
            to: address,
            gas: '0x5208',
            from: address,
            maxFeePerGas: '0xa',
            maxPriorityFeePerGas: '0x1',
          },
        ],
      },
    ]) {
      const error = await catchError(() => provider.request(request))

      expect(error).toMatchObject({ code: 4001 })
      expect((error as Error).cause).toBeInstanceOf(UserRejectedError)
    }
  })
})
