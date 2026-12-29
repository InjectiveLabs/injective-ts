import { base64 } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2'
import { keccak_256 } from '@noble/hashes/sha3'
import { utf8ToBytes } from '@noble/hashes/utils'
import { privateKeyToAccount } from 'viem/accounts'
import { fromViem } from '@injectivelabs/client/viem'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { fromOfflineSigner } from '@injectivelabs/client/cosmos'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import {
  hexToBytes,
  injectiveToEth,
  serializeStdSignDoc,
} from '@injectivelabs/client/encoding'
import {
  custom,
  createWalletClient,
  recoverMessageAddress,
  recoverTypedDataAddress,
} from 'viem'
import {
  signMessage,
  signTypedData,
  SignMessageError,
  SignTypedDataError,
} from '@injectivelabs/client/actions/signer'
import {
  SignerError,
  createClient,
  ValidationError,
  createBaseClient,
  AccountMismatchError,
  AutosignNotReadyError,
} from '@injectivelabs/client'
import { encodeTransfer } from './testing.js'
import { catchError } from '../actions/testing.js'
import {
  PRIMARY,
  createNode,
  PRIVATE_KEY,
  createWallet,
  isSignedByWallet,
} from './fakeNode.js'
import type { Hex, Signer, TypedData } from '@injectivelabs/client'

const EVM_CHAIN_ID = 1439
const OTHER_KEY = '02'.repeat(32)
const VIEM_ACCOUNT = privateKeyToAccount(`0x${PRIVATE_KEY}`)
const OTHER_VIEM_ACCOUNT = privateKeyToAccount(`0x${OTHER_KEY}`)
const { address: OTHER } = await fromPrivateKey(OTHER_KEY).getAccount()

const TRANSFER = encodeTransfer({ from: PRIMARY, to: OTHER })
const MISMATCH = {
  actualAddress: OTHER,
  expectedAddress: PRIMARY,
  name: 'AccountMismatchError',
}
const AUTOSIGN = {
  grants: [
    {
      authorization: {
        type: 'generic',
        msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
      },
    },
  ],
} as const

const LOGIN: TypedData = {
  primaryType: 'Login',
  domain: { name: 'Backend', chainId: 42161n },
  types: {
    Login: [
      { name: 'nonce', type: 'uint256' },
      { name: 'digest', type: 'bytes' },
      { name: 'roles', type: 'Role[]' },
    ],
    Role: [{ name: 'name', type: 'string' }],
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'chainId', type: 'uint256' },
    ],
  },
  message: {
    nonce: 2n ** 200n,
    digest: new Uint8Array([1, 2, 3]),
    roles: [{ name: 'trader' }, { name: 'admin' }],
  },
}

const recoverLogin = (signature: Hex): Promise<Hex> =>
  recoverTypedDataAddress({
    ...LOGIN,
    signature,
    message: { ...LOGIN.message, digest: '0x010203' },
  } as Parameters<typeof recoverTypedDataAddress>[0])

const createBrowserWallet = ({
  chainId = EVM_CHAIN_ID,
  accounts = [VIEM_ACCOUNT],
}: {
  chainId?: number
  accounts?: (typeof VIEM_ACCOUNT)[]
} = {}) => {
  const prompts: string[] = []
  const request = async ({ method, params }: any): Promise<unknown> => {
    const [account] = accounts

    switch (method) {
      case 'eth_chainId':
        return `0x${chainId.toString(16)}`
      case 'eth_accounts':
        return accounts.map(({ address }) => address)
      case 'personal_sign':
        prompts.push(method)

        return account!.signMessage({ message: { raw: params[0] } })
      case 'eth_signTypedData_v4':
        prompts.push(method)

        return account!.signTypedData(JSON.parse(params[1]))
      default:
        throw new Error(`Unexpected request: ${method}`)
    }
  }

  return {
    prompts,
    switchTo: (account: typeof VIEM_ACCOUNT) => {
      accounts = [account]
    },
    walletClient: createWalletClient({ transport: custom({ request }) }),
  }
}

const connect = (signer: Signer) => {
  const node = createNode()

  return { node, client: createClient({ ...node.options, signer }) }
}

describe('signMessage', () => {
  it.each<[string, () => Signer]>([
    ['a browser wallet', () => fromViem(createBrowserWallet().walletClient)],
    ['a viem account', () => fromViem(VIEM_ACCOUNT)],
    ['a local key', () => fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })],
    ['a digest signer', () => fromPrivateKey(PRIVATE_KEY, { mode: 'digest' })],
  ])('signs texts and bytes with %s', async (_, createSigner) => {
    const { client } = connect(createSigner())

    for (const message of [
      'Sign in',
      'Größe 😀',
      '0x6869',
      '',
      new Uint8Array([0, 255, 128]),
      ...Array.from({ length: 6 }, (_, index) => `nonce ${index}`),
    ]) {
      const signed = await client.signer.signMessage({ message })

      expect(signed).toMatchObject({ type: 'eip191', address: PRIMARY })
      expect(signed.pubKey).toHaveLength(33)
      expect(
        await recoverMessageAddress({
          signature: signed.signature as Hex,
          message: typeof message === 'string' ? message : { raw: message },
        }),
      ).toBe(VIEM_ACCOUNT.address)
    }
  })

  describe('with ADR-36', () => {
    const signAdr36 =
      (key: string, hash = keccak_256) =>
      async (_chainId: string, signer: string, data: string | Uint8Array) => {
        const bytes = typeof data === 'string' ? utf8ToBytes(data) : data
        const document = serializeStdSignDoc({
          memo: '',
          chain_id: '',
          sequence: '0',
          account_number: '0',
          fee: { gas: '0', amount: [] },
          msgs: [
            {
              type: 'sign/MsgSignData',
              value: { signer, data: base64.encode(bytes) },
            },
          ],
        })
        const wallet = fromPrivateKey(key, { mode: 'digest' })

        return {
          signature: base64.encode(await wallet.signDigest(hash(document))),
        }
      }
    const toAccounts = async (key: string) => {
      const account = await fromPrivateKey(key).getAccount()

      return [{ ...account, algo: 'ethsecp256k1', pubkey: account.pubKey }]
    }
    const createCosmosWallet = (
      signArbitrary: ReturnType<typeof signAdr36>,
      getAccounts = () => toAccounts(PRIVATE_KEY),
    ) =>
      fromOfflineSigner({
        getAccounts,
        signArbitrary,
        signDirect: () => Promise.reject(new Error('Not used')),
      })

    it.each([
      ['a text', 'Sign in <Größe>', 'keccak256', keccak_256],
      ['a text', 'Sign in <Größe>', 'SHA-256', sha256],
      ['bytes', new Uint8Array([0, 255]), 'keccak256', keccak_256],
    ])(
      'signs %s (%o) on Cosmos wallets that use %s',
      async (_name, message, _hash, hash) => {
        const signArbitrary = vi.fn(signAdr36(PRIVATE_KEY, hash))
        const { node, client } = connect(createCosmosWallet(signArbitrary))
        const { chainId } = node.options.network
        const { signature } = await signAdr36(PRIVATE_KEY, hash)(
          chainId,
          PRIMARY,
          message,
        )

        expect(await client.signer.signMessage({ message })).toEqual({
          signature,
          type: 'adr36',
          address: PRIMARY,
          pubKey: (await fromPrivateKey(PRIVATE_KEY).getAccount()).pubKey,
        })
        expect(signArbitrary).toHaveBeenCalledExactlyOnceWith(
          chainId,
          PRIMARY,
          message,
        )
      },
    )

    it('says so when the wallet changes its account meanwhile', async () => {
      let key = PRIVATE_KEY
      const { client } = connect(
        createCosmosWallet(
          (...request) => {
            key = OTHER_KEY

            return signAdr36(OTHER_KEY)(...request)
          },
          () => toAccounts(key),
        ),
      )

      expect(
        await catchError(() =>
          client.signer.signMessage({ message: 'Sign in' }),
        ),
      ).toMatchObject(MISMATCH)
    })

    it('does not pass off another signature as ADR-36', async () => {
      const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
      const personalSign = base64.encode(
        hexToBytes(await wallet.signMessage!('Sign in')),
      )

      for (const signature of [personalSign, 'c2ln', '%']) {
        const { client } = connect(
          createCosmosWallet(async () => ({ signature })),
        )
        const error = await catchError(() =>
          client.signer.signMessage({ message: 'Sign in' }),
        )

        expect(error).toBeInstanceOf(SignerError)
        expect(error).not.toBeInstanceOf(AccountMismatchError)
      }
    })
  })

  it('gives v as 27 or 28 when the wallet does not', async () => {
    const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
    const signature = await wallet.signMessage!('Sign in')
    const ledger: Signer = {
      ...wallet,
      signMessage: async () =>
        `${signature.slice(0, -2) as Hex}0${Number(`0x${signature.slice(-2)}`) - 27}`,
    }

    expect(
      await connect(ledger).client.signer.signMessage({ message: 'Sign in' }),
    ).toMatchObject({ signature })
  })

  it('rejects wallets that can not sign messages, and other input', async () => {
    const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
    const request = { message: 'Sign in' }
    const mute = connect({ ...wallet, signMessage: undefined })
    const direct = connect(fromPrivateKey(PRIVATE_KEY))
    const { client } = connect(wallet)

    for (const run of [
      () => mute.client.signer.signMessage(request),
      () => direct.client.signer.signMessage(request),
    ]) {
      const error = await catchError(run)

      expect(error).toMatchObject({ name: 'SignerError' })
      expect(SignMessageError.isError(error)).toBe(true)
    }

    await expect(
      client.signer.signMessage({ message: 1 as never }),
    ).rejects.toThrow(ValidationError)
    await expect(
      client.signer.signMessage(request, { signWith: 'me' as never }),
    ).rejects.toThrow(ValidationError)
  })

  it('does not ask the wallet when it is aborted already', async () => {
    const { prompts, walletClient } = createBrowserWallet()
    const { client } = connect(fromViem(walletClient))

    await expect(
      client.signer.signMessage(
        { message: 'Sign in' },
        { signal: AbortSignal.abort() },
      ),
    ).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(prompts).toEqual([])
  })
})

describe('signTypedData', () => {
  it.each<[string, () => Signer]>([
    [
      'a browser wallet on another chain',
      () => fromViem(createBrowserWallet({ chainId: 1 }).walletClient),
    ],
    ['a viem account', () => fromViem(VIEM_ACCOUNT)],
    ['a local key', () => fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })],
    ['a digest signer', () => fromPrivateKey(PRIVATE_KEY, { mode: 'digest' })],
  ])('signs the data of any domain with %s', async (_, createSigner) => {
    const { client } = connect(createSigner())
    const { address, signature } = await client.signer.signTypedData(LOGIN)

    expect(address).toBe(PRIMARY)
    expect(await recoverLogin(signature)).toBe(VIEM_ACCOUNT.address)
  })

  it('asks for nothing when the data does not fit its types', async () => {
    const { prompts, walletClient } = createBrowserWallet()
    const { client } = connect(fromViem(walletClient))

    for (const typedData of [
      { ...LOGIN, message: { ...LOGIN.message, nonce: -1 } },
      { ...LOGIN, primaryType: 'Permit' },
      { ...LOGIN, types: { Login: LOGIN.types.Login } },
      {},
    ]) {
      await expect(
        client.signer.signTypedData(typedData as TypedData),
      ).rejects.toThrow(ValidationError)
    }

    expect(prompts).toEqual([])
  })

  it('needs an EVM key', async () => {
    const { client } = connect(fromPrivateKey(PRIVATE_KEY))
    const error = await catchError(() => client.signer.signTypedData(LOGIN))

    expect(error).toBeInstanceOf(ValidationError)
    expect(SignTypedDataError.isError(error)).toBe(true)
  })
})

describe('signWith', () => {
  const REQUEST = { message: 'Sign in' }

  it('signs with the session on request, without any grant', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = createClient({
      ...node.options,
      signer: primary.wallet,
    }).extend(autosign(AUTOSIGN))
    const { sessionAddress } = await client.autosign.deriveKey()

    primary.signTypedData.mockClear()

    const message = await client.signer.signMessage(REQUEST, {
      signWith: 'session',
    })
    const typedData = await client.signer.signTypedData(LOGIN, {
      signWith: 'session',
    })

    expect(message).toMatchObject({ type: 'eip191', address: sessionAddress })
    expect(
      await recoverMessageAddress({
        ...REQUEST,
        signature: message.signature as Hex,
      }),
    ).toBe(injectiveToEth(sessionAddress))
    expect(typedData.address).toBe(sessionAddress)
    expect(await recoverLogin(typedData.signature)).toBe(
      injectiveToEth(sessionAddress),
    )
    expect(primary.signTypedData).not.toHaveBeenCalled()
    expect(await client.signer.getAddress()).toBe(PRIMARY)
    expect(await client.signer.signMessage(REQUEST)).toMatchObject({
      address: PRIMARY,
    })
    expect(node.accepted).toEqual([])
  })

  it('needs autosign, and a key on this device', async () => {
    const { client } = connect(createWallet().wallet)
    const session = { signWith: 'session' } as const
    const extended = client.extend(autosign(AUTOSIGN))

    for (const run of [
      () => client.signer.signMessage(REQUEST, session),
      () => client.signer.signTypedData(LOGIN, session),
    ]) {
      expect(await catchError(run)).toMatchObject({
        name: 'ValidationError',
        issues: [{ path: 'signWith' }],
      })
    }

    for (const run of [
      () => extended.signer.signMessage(REQUEST, session),
      () => extended.signer.signTypedData(LOGIN, session),
    ]) {
      expect(await catchError(run)).toBeInstanceOf(AutosignNotReadyError)
    }
  })

  it('has no methods without a signer', () => {
    const client = createClient(createNode().options)

    expect(client.signer).toEqual({})
    expectTypeOf(client.signer).not.toHaveProperty('signMessage')
    expectTypeOf(client).not.toExtend<Parameters<typeof signMessage>[0]>()
  })
})

describe('the account of the wallet', () => {
  it('follows the wallet unless it is pinned', async () => {
    const wallet = createBrowserWallet()
    const { client } = connect(fromViem(wallet.walletClient))

    expect(await client.signer.getAddress()).toBe(PRIMARY)
    wallet.switchTo(OTHER_VIEM_ACCOUNT)
    expect(await client.signer.getAddress()).toBe(OTHER)
  })

  it.each([PRIMARY, VIEM_ACCOUNT.address])(
    'signs nothing with another account than %s',
    async (address) => {
      const wallet = createBrowserWallet()
      const { node, client } = connect(
        fromViem(wallet.walletClient, { address }),
      )

      await client.tx.send(TRANSFER)
      wallet.prompts.length = 0
      wallet.switchTo(OTHER_VIEM_ACCOUNT)

      for (const run of [
        () => client.tx.send(TRANSFER),
        () => client.signer.signMessage({ message: 'Sign in' }),
        () => client.signer.signTypedData(LOGIN),
      ]) {
        const error = await catchError(run)

        expect(error).toBeInstanceOf(AccountMismatchError)
        expect(error).toMatchObject(MISMATCH)
      }

      expect(await client.signer.getAddress()).toBe(PRIMARY)
      expect(wallet.prompts).toEqual([])
      expect(node.accepted).toHaveLength(1)
    },
  )

  it('finds the pinned account among those of the wallet', async () => {
    const { walletClient } = createBrowserWallet({
      accounts: [VIEM_ACCOUNT, OTHER_VIEM_ACCOUNT],
    })
    const signTypedData = vi.fn(async (_parameters: unknown) => '0x' as Hex)
    const signer = fromViem(
      { signTypedData, getAddresses: () => walletClient.getAddresses() },
      { address: OTHER },
    )

    await signer.signTypedData(LOGIN)

    expect(signTypedData).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ account: OTHER_VIEM_ACCOUNT.address }),
    )
  })

  it.each([
    ['a viem account', fromViem(OTHER_VIEM_ACCOUNT, { address: PRIMARY })],
    [
      'a wallet client with one',
      fromViem(
        createWalletClient({
          account: OTHER_VIEM_ACCOUNT,
          transport: custom({ request: () => Promise.reject(new Error()) }),
        }),
        { address: PRIMARY },
      ),
    ],
  ])('refuses %s that is not the pinned one', async (_, signer) => {
    const { node, client } = connect(signer)

    for (const run of [
      () => client.tx.send(TRANSFER),
      () => client.signer.signMessage({ message: 'Sign in' }),
    ]) {
      expect(await catchError(run)).toMatchObject(MISMATCH)
    }

    expect(node.accepted).toEqual([])
  })

  it('pins the account of an offline signer', async () => {
    const accounts = await Promise.all(
      [OTHER_KEY, PRIVATE_KEY].map(async (key) => {
        const { address, pubKey } = await fromPrivateKey(key).getAccount()

        return { address, algo: 'ethsecp256k1', pubkey: pubKey }
      }),
    )
    const signDirect = vi.fn(fromPrivateKey(PRIVATE_KEY).signDirect)
    const signArbitrary = vi.fn(async () => ({ signature: 'c2ln' }))
    const wallet = {
      signDirect,
      signArbitrary,
      getAccounts: async () => accounts,
    }
    const { node, client } = connect(
      fromOfflineSigner(wallet, { address: VIEM_ACCOUNT.address }),
    )

    await client.tx.send(TRANSFER)
    expect(node.last().signedBy).toBe(PRIMARY)

    accounts.pop()
    signDirect.mockClear()

    for (const run of [
      () => client.tx.send(TRANSFER),
      () => client.signer.signMessage({ message: 'Sign in' }),
    ]) {
      expect(await catchError(run)).toMatchObject(MISMATCH)
    }

    expect(signDirect).not.toHaveBeenCalled()
    expect(signArbitrary).not.toHaveBeenCalled()
    expect(node.accepted).toHaveLength(1)
  })

  it('rejects an invalid address right away', () => {
    expect(() => fromViem(VIEM_ACCOUNT, { address: '0x12' })).toThrow(
      ValidationError,
    )
    expect(() =>
      fromOfflineSigner(
        {
          getAccounts: async () => [],
          signAmino: () => Promise.reject(new Error('Not used')),
        },
        { address: 'inj1' },
      ),
    ).toThrow(ValidationError)
  })

  it('rejects what another account signed off-chain', async () => {
    const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
    const other = fromPrivateKey(OTHER_KEY, { mode: 'eip712' })
    const client = createBaseClient({
      signer: {
        ...wallet,
        signMessage: other.signMessage,
        signTypedData: other.signTypedData,
      },
    })

    for (const run of [
      () => signMessage(client, { message: 'Sign in' }),
      () => signTypedData(client, LOGIN),
    ]) {
      expect(await catchError(run)).toMatchObject(MISMATCH)
    }
  })
})

describe('the chain of the wallet', () => {
  it('lets a session send on any chain', async () => {
    const node = createNode()
    const vault = memoryVault()
    const wrongWallet = createBrowserWallet({ chainId: 1 })
    const createSigningClient = ({ walletClient }: typeof wrongWallet) =>
      createClient({
        ...node.options,
        signer: fromViem(walletClient),
      }).extend(autosign({ ...AUTOSIGN, vault }))

    const { sessionAddress } = await createSigningClient(
      createBrowserWallet(),
    ).autosign.setup()

    await createSigningClient(wrongWallet).tx.send(TRANSFER)

    expect(node.last().signedBy).toBe(sessionAddress)
    expect(wrongWallet.prompts).toEqual([])
  })

  it.each([
    ['a viem account', () => VIEM_ACCOUNT],
    [
      'a wallet client with a local account',
      () =>
        createWalletClient({
          account: VIEM_ACCOUNT,
          transport: custom({
            request: () => Promise.reject(new Error('Not asked')),
          }),
        }),
    ],
  ])('signs for Injective EVM with %s', async (_, createInput) => {
    const signer = fromViem(createInput())
    const signTypedDataSpy = vi.spyOn(signer, 'signTypedData')
    const { node, client } = connect(signer)

    await client.tx.send(TRANSFER)

    expect(signTypedDataSpy.mock.lastCall![0].domain.chainId).toBe(EVM_CHAIN_ID)
    expect(
      isSignedByWallet(node.last(), {
        wallet: signer,
        signTypedData: signTypedDataSpy,
      }),
    ).toBe(true)
    expect(await signer.getPubKey?.()).toEqual(
      Uint8Array.from(node.last().pubKey),
    )
  })
})
