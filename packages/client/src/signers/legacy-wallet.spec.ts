import { base64 } from '@scure/base'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { testnet } from '../types/index.js'
import { resolveAccount } from '../tx/signing.js'
import { fromWalletStrategy } from './legacy-wallet.js'
import {
  SignerError,
  ValidationError,
  UserRejectedError,
} from '../errors/index.js'
import {
  hexToBytes,
  buildStdSignDoc,
  buildEip712V2TypedData,
} from '../encoding/index.js'
import type { WalletStrategyLike, LegacyWalletSigner } from './legacy-wallet.js'
import type {
  Eip712Signer,
  SignDocBytes,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const ETH_ADDRESS = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'
const OTHER_ETH_ADDRESS = '0x0000000000000000000000000000000000000001'
const PUB_KEY = hexToBytes(
  '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f',
)
const SIGNATURE = new Uint8Array(64).fill(7)
const SIGNATURE_HEX = '07'.repeat(65)
const SIGN_DOC: SignDocBytes = {
  chainId: 'injective-1',
  accountNumber: 42n,
  bodyBytes: new Uint8Array([1, 2]),
  authInfoBytes: new Uint8Array([3, 4]),
}
const TX = {
  memo: '',
  msgs: [],
  sequence: 7n,
  accountNumber: 42n,
  timeoutHeight: 1000n,
  chainId: 'injective-1',
  fee: { gas: 200000n, amount: [] },
}
const STD_SIGN_DOC = buildStdSignDoc(TX)
const TYPED_DATA = buildEip712V2TypedData({ ...TX, typedDataChainId: 1 })

const unsupported = async (): Promise<never> => {
  throw new Error('Not supported by this wallet')
}

const createStrategy = (
  wallet: string,
  overrides: Partial<WalletStrategyLike> = {},
) => {
  let currentWallet = wallet

  return {
    getPubKey: unsupported,
    signArbitrary: unsupported,
    getEthereumChainId: unsupported,
    signEip712TypedData: unsupported,
    signCosmosTransaction: unsupported,
    signAminoCosmosTransaction: unsupported,
    getAddresses: async () => [ETH_ADDRESS],
    ...overrides,
    getWallet: () => currentWallet,
    setWallet: (nextWallet: string) => {
      currentWallet = nextWallet
    },
  }
}

const catchError = async (run: () => unknown): Promise<unknown> => {
  try {
    await run()
  } catch (error) {
    return error
  }

  throw new Error('Expected it to throw')
}

const throwing = (error: unknown) => async (): Promise<never> => {
  throw error
}

describe('fromWalletStrategy', () => {
  it.each([
    ['magic', 'eip712'],
    ['rabby', 'eip712'],
    ['privy', 'eip712'],
    ['BitGet', 'eip712'],
    ['ledger', 'eip712'],
    ['phantom', 'eip712'],
    ['rainbow', 'eip712'],
    ['turnkey', 'eip712'],
    ['metamask', 'eip712'],
    ['keplr-evm', 'eip712'],
    ['okx-wallet', 'eip712'],
    ['private-key', 'eip712'],
    ['trezor-bip32', 'eip712'],
    ['trezor-bip44', 'eip712'],
    ['trust-wallet', 'eip712'],
    ['ledger-legacy', 'eip712'],
    ['wallet-connect', 'eip712'],
    ['cosmostation-eth', 'eip712'],
    ['ledger-cosmos', 'cosmos-amino'],
    ['leap', 'cosmos-direct'],
    ['keplr', 'cosmos-direct'],
    ['ninji', 'cosmos-direct'],
    ['owallet', 'cosmos-direct'],
    ['cosmostation', 'cosmos-direct'],
    ['private-key-cosmos', 'cosmos-direct'],
  ])('makes %s an %s signer', (wallet, type) => {
    expect(fromWalletStrategy(createStrategy(wallet)).type).toBe(type)
  })

  it('asks for the type of an unknown wallet', () => {
    const strategy = createStrategy('new-wallet')

    expect(() => fromWalletStrategy(strategy)).toThrow(SignerError)
    expect(() => fromWalletStrategy(strategy)).toThrow(/new-wallet.*`type`/)
    expect(fromWalletStrategy(strategy, { type: 'cosmos-direct' }).type).toBe(
      'cosmos-direct',
    )
  })

  it.each([
    [{ type: 'evm' }, 'type'],
    [{ address: 1 }, 'address'],
    [{ eip712Version: 'v3' }, 'eip712Version'],
    [{ ethereumChainId: 0 }, 'ethereumChainId'],
    [{ ethereumChainId: 1.5 }, 'ethereumChainId'],
  ])('rejects the options %o', (options, path) => {
    expect(() =>
      fromWalletStrategy(createStrategy('metamask'), options as never),
    ).toThrow(
      expect.objectContaining({
        name: 'ValidationError',
        issues: [expect.objectContaining({ path })],
      }),
    )
  })

  it('explains that the strategy has no wallet', async () => {
    const cause = new Error('No wallet selected')
    const broken = {
      ...createStrategy('metamask'),
      getWallet: () => {
        throw cause
      },
    }

    expect(await catchError(() => fromWalletStrategy(broken))).toMatchObject({
      cause,
      name: 'SignerError',
    })
    expect(
      await catchError(() => fromWalletStrategy({} as never)),
    ).toBeInstanceOf(SignerError)
  })

  it('passes the argument that Magic destructures', async () => {
    const getAddresses = async (args?: unknown) => {
      const { provider } = args as { provider?: string }

      return provider ? [] : [ETH_ADDRESS]
    }
    const signer = fromWalletStrategy(
      createStrategy('magic', { getAddresses }),
      { type: 'eip712' },
    )

    expect(await signer.getAddress()).toBe(ETH_ADDRESS)
  })

  it('lets the type be chosen', () => {
    const strategy = createStrategy('keplr')
    const eip712 = fromWalletStrategy(strategy, { type: 'eip712' })
    const amino = fromWalletStrategy(strategy, { type: 'cosmos-amino' })
    const direct = fromWalletStrategy(createStrategy('metamask'), {
      type: 'cosmos-direct',
    })

    expectTypeOf(eip712).toEqualTypeOf<Eip712Signer>()
    expectTypeOf(amino).toEqualTypeOf<CosmosAminoSigner>()
    expectTypeOf(direct).toEqualTypeOf<CosmosDirectSigner>()
    expectTypeOf(
      fromWalletStrategy(strategy),
    ).toEqualTypeOf<LegacyWalletSigner>()
    expect(eip712.type).toBe('eip712')
    expect(amino.type).toBe('cosmos-amino')
    expect(direct.type).toBe('cosmos-direct')
  })

  it('refuses to go on with another wallet', async () => {
    const strategy = createStrategy('metamask', {
      getEthereumChainId: async () => '0x1',
      getPubKey: async () => base64.encode(PUB_KEY),
      signEip712TypedData: async () => SIGNATURE_HEX,
      signArbitrary: async () => base64.encode(SIGNATURE),
    })
    const eip712 = fromWalletStrategy(strategy, { type: 'eip712' })
    const amino = fromWalletStrategy(strategy, { type: 'cosmos-amino' })
    const direct = fromWalletStrategy(strategy, { type: 'cosmos-direct' })

    strategy.setWallet('rabby')

    for (const run of [
      () => eip712.getAddress(),
      () => eip712.getChainId?.(),
      () => eip712.signTypedData(TYPED_DATA),
      () => direct.getAccount(),
      () => direct.signDirect(ADDRESS, SIGN_DOC),
      () => direct.signArbitrary?.('injective-1', ADDRESS, 'text'),
      () => amino.signAmino(ADDRESS, STD_SIGN_DOC),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(SignerError)
      expect(error).toMatchObject({
        message: expect.stringContaining('from metamask to rabby'),
      })
    }
  })

  it('does not sign when the wallet changes while it is asked', async () => {
    const signEip712TypedData = vi.fn(async () => SIGNATURE_HEX)
    const strategy = createStrategy('metamask', {
      signEip712TypedData,
      getAddresses: async () => {
        strategy.setWallet('rabby')

        return [ETH_ADDRESS]
      },
    })
    const signer = fromWalletStrategy(strategy, { type: 'eip712' })

    await expect(signer.signTypedData(TYPED_DATA)).rejects.toThrow(SignerError)
    expect(signEip712TypedData).not.toHaveBeenCalled()
  })

  it.each([
    'ledger',
    'trezor-bip32',
    'trezor-bip44',
    'ledger-cosmos',
    'ledger-legacy',
  ])('stays on the first address of %s', async (wallet) => {
    const getAddresses = vi
      .fn(async () => [OTHER_ETH_ADDRESS])
      .mockRejectedValueOnce(new Error('Device is locked'))
      .mockResolvedValueOnce([ETH_ADDRESS])
    const signEip712TypedData = vi.fn(async () => SIGNATURE_HEX)
    const signer = fromWalletStrategy(
      createStrategy(wallet, { getAddresses, signEip712TypedData }),
      { type: 'eip712' },
    )

    await expect(signer.getAddress()).rejects.toThrow('Device is locked')
    expect(
      await Promise.all([signer.getAddress(), signer.getAddress()]),
    ).toEqual([ETH_ADDRESS, ETH_ADDRESS])

    await signer.signTypedData(TYPED_DATA)

    expect(signEip712TypedData).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(TYPED_DATA),
      ETH_ADDRESS,
    )
  })

  it.each([
    ['ledger', ETH_ADDRESS],
    ['trezor-bip44', ETH_ADDRESS.toLowerCase()],
    ['metamask', ADDRESS],
  ])(
    'signs with the given address of %s without listing any',
    async (wallet, address) => {
      const getAddresses = vi.fn(async () => [OTHER_ETH_ADDRESS])
      const signEip712TypedData = vi.fn(async () => SIGNATURE_HEX)
      const signer = fromWalletStrategy(
        createStrategy(wallet, { getAddresses, signEip712TypedData }),
        { address, type: 'eip712' },
      )

      expect(await signer.getAddress()).toBe(ETH_ADDRESS)

      await signer.signTypedData(TYPED_DATA)

      expect(signEip712TypedData).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify(TYPED_DATA),
        ETH_ADDRESS,
      )
      expect(getAddresses).not.toHaveBeenCalled()
    },
  )

  it.each([ADDRESS, ETH_ADDRESS])(
    'uses the public key of the given address %s',
    async (address) => {
      const getPubKey = vi.fn(async () => base64.encode(PUB_KEY))
      const strategy = createStrategy('ledger-cosmos', {
        getPubKey,
        getAddresses: unsupported,
      })

      for (const signer of [
        fromWalletStrategy(strategy, { address, type: 'cosmos-amino' }),
        fromWalletStrategy(strategy, { address, type: 'cosmos-direct' }),
      ]) {
        expect(await signer.getAccount()).toEqual({
          address: ADDRESS,
          pubKey: PUB_KEY,
        })
      }

      expect(getPubKey.mock.calls).toEqual([[ADDRESS], [ADDRESS]])
    },
  )

  it('refuses to go on with another wallet, even with an address', async () => {
    const strategy = createStrategy('ledger')
    const signer = fromWalletStrategy(strategy, {
      type: 'eip712',
      address: ETH_ADDRESS,
    })

    strategy.setWallet('trezor-bip44')

    await expect(signer.getAddress()).rejects.toThrow(SignerError)
  })

  it.each(['', '0x1234'])('rejects the address "%s"', (address) => {
    expect(() =>
      fromWalletStrategy(createStrategy('ledger'), { address }),
    ).toThrow(ValidationError)
  })

  it('follows the account of a browser wallet', async () => {
    const getAddresses = vi
      .fn(async () => [OTHER_ETH_ADDRESS])
      .mockResolvedValueOnce([ETH_ADDRESS])
    const signer = fromWalletStrategy(
      createStrategy('metamask', { getAddresses }),
      { type: 'eip712' },
    )

    expect(await signer.getAddress()).toBe(ETH_ADDRESS)
    expect(await signer.getAddress()).toBe(OTHER_ETH_ADDRESS)
  })

  it.each([
    ['message', new Error('User denied message signature')],
    ['legacy message', new Error('The request has been rejected')],
    ['Trezor message', new Error('Cancelled')],
    ['Ledger message', new Error('UserRefusedOnDevice')],
    ['code', { code: 4001, message: 'Nope' }],
  ])('recognizes a rejection by its %s', async (_, cause) => {
    const reject = throwing(cause)
    const strategy = createStrategy('keplr', {
      signArbitrary: reject,
      signEip712TypedData: reject,
      signCosmosTransaction: reject,
      signAminoCosmosTransaction: reject,
    })
    const eip712 = fromWalletStrategy(strategy, { type: 'eip712' })
    const amino = fromWalletStrategy(strategy, { type: 'cosmos-amino' })
    const direct = fromWalletStrategy(strategy, { type: 'cosmos-direct' })

    for (const run of [
      () => eip712.signTypedData(TYPED_DATA),
      () => amino.signAmino(ADDRESS, STD_SIGN_DOC),
      () => direct.signDirect(ADDRESS, SIGN_DOC),
      () => direct.signArbitrary?.('injective-1', ADDRESS, 'text'),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(UserRejectedError)
      expect(error).toMatchObject({ cause })
    }
  })

  it('maps other failures', async () => {
    const cause = new Error('Wallet is locked')
    const strategy = createStrategy('metamask', {
      getAddresses: throwing(cause),
      getEthereumChainId: throwing(cause),
      signCosmosTransaction: throwing(cause),
    })
    const eip712 = fromWalletStrategy(strategy, { type: 'eip712' })
    const direct = fromWalletStrategy(strategy, { type: 'cosmos-direct' })

    for (const run of [
      () => eip712.getAddress(),
      () => eip712.getChainId?.(),
      () => direct.getAccount(),
      () => direct.signDirect(ADDRESS, SIGN_DOC),
    ]) {
      expect(await catchError(run)).toMatchObject({
        cause,
        name: 'SignerError',
        message: cause.message,
      })
    }
  })
})

describe('fromWalletStrategy with an EVM wallet', () => {
  it.each([ADDRESS, ETH_ADDRESS, ETH_ADDRESS.toLowerCase()])(
    'returns %s in its 0x form',
    async (address) => {
      const signer = fromWalletStrategy(
        createStrategy('magic', { getAddresses: async () => [address] }),
        { type: 'eip712' },
      )

      expect(await signer.getAddress()).toBe(ETH_ADDRESS)
    },
  )

  it.each([[[]], [['']], [['not an address']]])(
    'throws when the addresses are %j',
    async (addresses) => {
      const signer = fromWalletStrategy(
        createStrategy('metamask', { getAddresses: async () => addresses }),
        { type: 'eip712' },
      )

      await expect(signer.getAddress()).rejects.toThrow(SignerError)
    },
  )

  it.each([
    ['0x6f0', 1776],
    ['1776', 1776],
    ['aa36a7', 11155111],
  ])('reads the chain id %s', async (chainId, expected) => {
    const signer = fromWalletStrategy(
      createStrategy('metamask', { getEthereumChainId: async () => chainId }),
      { type: 'eip712' },
    )

    expect(await signer.getChainId?.()).toBe(expected)
  })

  it.each(['', '0x', 'eip155:1'])(
    'throws when the chain id is "%s"',
    async (chainId) => {
      const signer = fromWalletStrategy(
        createStrategy('metamask', { getEthereumChainId: async () => chainId }),
        { type: 'eip712' },
      )

      await expect(signer.getChainId?.()).rejects.toThrow(SignerError)
    },
  )

  it.each(['metamask', 'magic'])(
    'prefers the given chain id for %s',
    async (wallet) => {
      const signer = fromWalletStrategy(createStrategy(wallet), {
        type: 'eip712',
        ethereumChainId: 1776,
      })

      expect(await signer.getChainId?.()).toBe(1776)
    },
  )

  it.each(['magic', 'turnkey'])(
    'leaves the chain of %s to the network',
    async (wallet) => {
      const account = await resolveAccount(
        fromWalletStrategy(createStrategy(wallet)),
        testnet,
      )

      expect(account).toMatchObject({
        address: ADDRESS,
        typedDataChainId: testnet.ethereumChainId,
      })
    },
  )

  it.each([SIGNATURE_HEX, `0x${SIGNATURE_HEX}`])(
    'signs typed data, returning %s with the prefix',
    async (signature) => {
      const signEip712TypedData = vi.fn(async () => signature)
      const signer = fromWalletStrategy(
        createStrategy('metamask', {
          signEip712TypedData,
          getAddresses: async () => [ADDRESS],
        }),
        { type: 'eip712', eip712Version: 'v1' },
      )

      expect(signer.eip712Version).toBe('v1')
      expect(await signer.signTypedData(TYPED_DATA)).toBe(`0x${SIGNATURE_HEX}`)
      expect(signEip712TypedData).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify(TYPED_DATA),
        ETH_ADDRESS,
      )
    },
  )

  it.each([
    ['text', 'Sign in', 'Sign in'],
    ['a text in hex', '0x6869', '0x307836383639'],
    ['bytes', new Uint8Array([1, 255]), '0x01ff'],
  ])('signs %s as a message', async (_, message, expected) => {
    for (const wallet of ['metamask', 'privy', 'turnkey', 'wallet-connect']) {
      const signArbitrary = vi.fn(async () => SIGNATURE_HEX)
      const signer = fromWalletStrategy(
        createStrategy(wallet, { signArbitrary }),
        { type: 'eip712' },
      )

      expect(await signer.signMessage?.(message)).toBe(`0x${SIGNATURE_HEX}`)
      expect(signArbitrary).toHaveBeenCalledExactlyOnceWith(
        ETH_ADDRESS,
        expected,
      )
    }
  })

  it('has no messages for Magic, which can not sign them', () => {
    const signer = fromWalletStrategy(createStrategy('magic'))

    expect(signer).not.toHaveProperty('signMessage')
  })

  it('defaults to V2', () => {
    const signer = fromWalletStrategy(createStrategy('metamask'))

    expect(signer).toMatchObject({ eip712Version: 'v2' })
  })
})

describe('fromWalletStrategy with a Cosmos wallet', () => {
  it.each([
    ['keplr', ADDRESS],
    ['ledger-cosmos', ADDRESS],
    ['private-key-cosmos', ETH_ADDRESS],
  ])('returns the account of %s', async (wallet, address) => {
    const getPubKey = vi.fn(async () => base64.encode(PUB_KEY))
    const signer = fromWalletStrategy(
      createStrategy(wallet, {
        getPubKey,
        getAddresses: async () => [address],
      }),
      { type: 'cosmos-direct' },
    )

    expect(await signer.getAccount()).toEqual({
      address: ADDRESS,
      pubKey: PUB_KEY,
    })
    expect(getPubKey).toHaveBeenCalledExactlyOnceWith(ADDRESS)
  })

  it.each([
    ['no address', { getAddresses: async () => [] }],
    ['an empty key', { getPubKey: async () => '' }],
    ['a key that is not base64', { getPubKey: async () => 'not base64!' }],
  ])('throws when there is %s', async (_, overrides) => {
    const signer = fromWalletStrategy(
      createStrategy('keplr', {
        getPubKey: async () => base64.encode(PUB_KEY),
        ...overrides,
      }),
      { type: 'cosmos-direct' },
    )

    await expect(signer.getAccount()).rejects.toThrow(SignerError)
  })

  it.each([
    ['base64', base64.encode(SIGNATURE)],
    ['bytes', SIGNATURE],
    ['a StdSignature', { signature: base64.encode(SIGNATURE) }],
  ])('signs directly, with the signature as %s', async (_, signature) => {
    const bodyBytes = new Uint8Array([9])
    const signCosmosTransaction = vi.fn(async () => ({
      signature,
      signed: {
        ...SIGN_DOC,
        bodyBytes,
        accountNumber: { toString: () => '43' },
      },
    }))
    const signer = fromWalletStrategy(
      createStrategy('keplr', { signCosmosTransaction }),
      { type: 'cosmos-direct' },
    )

    expect(await signer.signDirect(ADDRESS, SIGN_DOC)).toEqual({
      signature: SIGNATURE,
      signed: { ...SIGN_DOC, bodyBytes, accountNumber: 43n },
    })
    expect(signCosmosTransaction).toHaveBeenCalledExactlyOnceWith({
      address: ADDRESS,
      accountNumber: 42,
      chainId: SIGN_DOC.chainId,
      txRaw: {
        signatures: [],
        bodyBytes: SIGN_DOC.bodyBytes,
        authInfoBytes: SIGN_DOC.authInfoBytes,
      },
    })
  })

  it.each([
    ['what the wallet signed', { ...STD_SIGN_DOC, memo: 'edited' }, 'edited'],
    ['the request when it returns nothing', undefined, STD_SIGN_DOC.memo],
  ])('signs with amino, returning %s', async (_, signed, memo) => {
    const signAminoCosmosTransaction = vi.fn(async () => ({
      signed,
      signature: { signature: base64.encode(SIGNATURE) },
    }))
    const signer = fromWalletStrategy(
      createStrategy('ledger-cosmos', { signAminoCosmosTransaction }),
      { type: 'cosmos-amino' },
    )

    expect(await signer.signAmino(ADDRESS, STD_SIGN_DOC)).toEqual({
      signature: SIGNATURE,
      signed: { ...STD_SIGN_DOC, memo },
    })
    expect(signAminoCosmosTransaction).toHaveBeenCalledExactlyOnceWith({
      address: ADDRESS,
      signDoc: STD_SIGN_DOC,
    })
  })

  it('signs texts', async () => {
    const signArbitrary = vi.fn(async () => base64.encode(SIGNATURE))
    const signer = fromWalletStrategy(
      createStrategy('keplr', { signArbitrary }),
      { type: 'cosmos-direct' },
    )

    expect(await signer.signArbitrary?.('injective-1', ADDRESS, 'text')).toBe(
      base64.encode(SIGNATURE),
    )
    expect(signArbitrary).toHaveBeenCalledExactlyOnceWith(ADDRESS, 'text')
  })

  it.each([undefined, ''])(
    'throws when the signature of a text is %j',
    async (signature) => {
      const signer = fromWalletStrategy(
        createStrategy('leap', { signArbitrary: async () => signature }),
        { type: 'cosmos-direct' },
      )

      await expect(
        signer.signArbitrary?.('injective-1', ADDRESS, 'text'),
      ).rejects.toThrow('does not support arbitrary signing')
    },
  )
})

describe('fromWalletStrategy with a wallet that only signs texts', () => {
  const sign = (wallet: string, message: string | Uint8Array) => {
    const signArbitrary = vi.fn(async () => SIGNATURE_HEX)
    const signer = fromWalletStrategy(createStrategy(wallet, { signArbitrary }))
    const run = async () =>
      signer.type === 'eip712'
        ? signer.signMessage?.(message)
        : signer.signArbitrary?.('injective-1', ADDRESS, message)

    return { run, signArbitrary }
  }

  describe.each([
    'ledger',
    'ledger-legacy',
    'trezor-bip32',
    'trezor-bip44',
    'cosmostation',
    'ledger-cosmos',
  ])('%s', (wallet) => {
    it.each(['Sign in', '0x6869', '\uFEFFSign in', 'h\u00E9 \u{1F600}', ''])(
      'signs %j, also as bytes',
      async (text) => {
        for (const message of [text, new TextEncoder().encode(text)]) {
          const { run, signArbitrary } = sign(wallet, message)

          await run()
          expect(signArbitrary).toHaveBeenCalledExactlyOnceWith(
            expect.any(String),
            text,
          )
        }
      },
    )

    it('refuses other bytes before it asks the wallet', async () => {
      const { run, signArbitrary } = sign(wallet, new Uint8Array([1, 255]))
      const error = await catchError(run)

      expect(error).toBeInstanceOf(SignerError)
      expect(error).toMatchObject({
        message: expect.stringMatching(/only sign.*UTF-8/),
      })
      expect(signArbitrary).not.toHaveBeenCalled()
    })
  })
})
