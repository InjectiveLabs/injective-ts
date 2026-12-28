import { base64 } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { fromViem } from './viem.js'
import { fromPrivateKey } from './local.js'
import { fromOfflineSigner } from './cosmos.js'
import { SignerError, UserRejectedError } from '../errors/index.js'
import {
  buildTxBody,
  buildSignDoc,
  buildAuthInfo,
  buildStdSignDoc,
  recoverTypedDataPubKey,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
  computeDirectSignDigest,
} from '../encoding/index.js'
import type { ViemWalletClientLike, ViemLocalAccountLike } from './viem.js'
import type {
  CosmosAccountData,
  CosmosSignatureLike,
  OfflineAminoSignerLike,
  OfflineDirectSignerLike,
} from './cosmos.js'
import type {
  Hex,
  EncodedMsg,
  DigestSigner,
  Eip712Signer,
  SignDocBytes,
  CosmosAminoSigner,
  CosmosDirectSigner,
  InjectiveTypedData,
} from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const ETH_ADDRESS = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'
const OTHER_ETH_ADDRESS = '0x0000000000000000000000000000000000000001'
const PUB_KEY =
  '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f'
const PRIVATE_KEY = new Uint8Array(32).fill(1)
const PRIVATE_KEY_HEX = '01'.repeat(32)
const DIRECT_DIGEST =
  '0eaf82c53757b188884fb56acfa54f26c427e46f60eb2c2638fc3958b95e76b4'
const DIRECT_SIGNATURE =
  '90561ffab014642dbe893efdc7da2cca1c46336e4abd678d15228c9246d74828' +
  '058265adc3acfe75be5a6c1f23f12394521c5a6c423e0c636f9cf97eec4a7a07'
const EIP712_V2_SIGNATURE: Hex = `0x${
  '6d984cb119a49c4d3eb4524ea7dde95a3a9537b62364fd6c03e2ea938b84e8d8' +
  '138839d815e6ddd6ea8c26dc5ce03d2f61b58730386563a3796b1510c5ee9d141c'
}`

const COINS = [{ denom: 'inj', amount: '10000000000000000' }]
const MSG_JSON = { from_address: ADDRESS, to_address: ADDRESS, amount: COINS }
const MSG: EncodedMsg = {
  typeUrl: '/cosmos.bank.v1beta1.MsgSend',
  value: MsgSend.toBinary({
    fromAddress: ADDRESS,
    toAddress: ADDRESS,
    amount: COINS,
  }),
  toAmino: () => ({ type: 'cosmos-sdk/MsgSend', value: MSG_JSON }),
  toProtoJson: () => MSG_JSON,
}

const TX = {
  memo: '',
  msgs: [MSG],
  sequence: 7n,
  accountNumber: 42n,
  timeoutHeight: 1000n,
  chainId: 'injective-1',
  typedDataChainId: 1,
  fee: {
    gas: 200000n,
    amount: [{ denom: 'inj', amount: '32000000000000' }],
  },
}

const SIGN_DOC: SignDocBytes = {
  chainId: TX.chainId,
  accountNumber: TX.accountNumber,
  bodyBytes: buildTxBody(TX),
  authInfoBytes: buildAuthInfo({
    fee: TX.fee,
    signerInfos: [
      {
        sequence: TX.sequence,
        signMode: 'direct',
        pubKey: hexToBytes(PUB_KEY),
      },
    ],
  }),
}
const STD_SIGN_DOC = buildStdSignDoc(TX)
const TYPED_DATA = buildEip712V2TypedData(TX)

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

describe('fromPrivateKey', () => {
  it('signs in direct mode by default', async () => {
    const signer = fromPrivateKey(PRIVATE_KEY)
    const { address, pubKey } = await signer.getAccount()
    const { signed, signature } = await signer.signDirect(address, SIGN_DOC)

    expectTypeOf(signer).toEqualTypeOf<CosmosDirectSigner>()
    expect(signer.type).toBe('cosmos-direct')
    expect(address).toBe(ADDRESS)
    expect(bytesToHex(pubKey)).toBe(PUB_KEY)
    expect(signed).toEqual(SIGN_DOC)
    expect(bytesToHex(signature)).toBe(DIRECT_SIGNATURE)
  })

  it('refuses to sign for another address', async () => {
    const signer = fromPrivateKey(PRIVATE_KEY)

    await expect(signer.signDirect('inj1other', SIGN_DOC)).rejects.toThrow(
      SignerError,
    )
  })

  it('signs typed data in eip712 mode', async () => {
    const signer = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

    expectTypeOf(signer).toEqualTypeOf<Eip712Signer>()
    expect(signer.type).toBe('eip712')
    expect(signer.eip712Version).toBe('v2')
    expect(await signer.getAddress()).toBe(ETH_ADDRESS)
    expect(bytesToHex((await signer.getPubKey?.())!)).toBe(PUB_KEY)
    expect(await signer.signTypedData(TYPED_DATA)).toBe(EIP712_V2_SIGNATURE)
  })

  it('signs V1 typed data', async () => {
    const signer = fromPrivateKey(PRIVATE_KEY, {
      mode: 'eip712',
      eip712Version: 'v1',
    })
    const typedData = buildEip712V1TypedData(TX)
    const signature = await signer.signTypedData(typedData)

    expect(signer.eip712Version).toBe('v1')
    expect(bytesToHex(recoverTypedDataPubKey(typedData, signature))).toBe(
      PUB_KEY,
    )
  })

  it('signs digests in digest mode', async () => {
    const signer = fromPrivateKey(PRIVATE_KEY, { mode: 'digest' })
    const digest = computeDirectSignDigest(buildSignDoc(SIGN_DOC))
    const { address, pubKey } = await signer.getAccount()

    expectTypeOf(signer).toEqualTypeOf<DigestSigner>()
    expect(signer.type).toBe('digest')
    expect(address).toBe(ADDRESS)
    expect(bytesToHex(pubKey)).toBe(PUB_KEY)
    expect(bytesToHex(digest)).toBe(DIRECT_DIGEST)
    expect(bytesToHex(await signer.signDigest(digest))).toBe(DIRECT_SIGNATURE)
    await expect(signer.signDigest(new Uint8Array(31))).rejects.toThrow(
      SignerError,
    )
  })

  it('accepts hex with and without the prefix', async () => {
    for (const key of [PRIVATE_KEY_HEX, `0x${PRIVATE_KEY_HEX}`]) {
      const { address } = await fromPrivateKey(key).getAccount()

      expect(address).toBe(ADDRESS)
    }
  })

  it('keeps its own copy of the key', async () => {
    const key = PRIVATE_KEY.slice()
    const signer = fromPrivateKey(key)

    key.fill(0)

    const { signature } = await signer.signDirect(ADDRESS, SIGN_DOC)

    expect(bytesToHex(signature)).toBe(DIRECT_SIGNATURE)
  })

  it.each([
    ['empty', ''],
    ['not hex', 'zz'.repeat(32)],
    ['too short', new Uint8Array(31).fill(1)],
    ['too long', `0x${'01'.repeat(33)}`],
    ['zero', new Uint8Array(32)],
    ['the curve order', secp256k1.CURVE.n.toString(16)],
  ])('rejects a key that is %s', async (_, key) => {
    const error = await catchError(() => fromPrivateKey(key))

    expect(error).toBeInstanceOf(SignerError)
    expect(error).not.toHaveProperty('cause')
  })
})

const localAccount = (
  signTypedData: ViemLocalAccountLike['signTypedData'] = async () =>
    EIP712_V2_SIGNATURE,
): ViemLocalAccountLike => ({ address: ETH_ADDRESS, signTypedData })

const walletClient = (
  overrides: Partial<ViemWalletClientLike> = {},
): ViemWalletClientLike => ({
  account: { address: ETH_ADDRESS },
  signTypedData: async () => EIP712_V2_SIGNATURE,
  ...overrides,
})

describe('fromViem', () => {
  it('signs with a local account', async () => {
    const signTypedData = vi.fn(async (): Promise<Hex> => EIP712_V2_SIGNATURE)
    const signer = fromViem(localAccount(signTypedData))

    expect(signer.type).toBe('eip712')
    expect(signer.eip712Version).toBe('v2')
    expect(signer.getChainId).toBeUndefined()
    expect(await signer.getAddress()).toBe(ETH_ADDRESS)
    expect(await signer.signTypedData(TYPED_DATA)).toBe(EIP712_V2_SIGNATURE)
    expect(signTypedData).toHaveBeenCalledExactlyOnceWith(TYPED_DATA)
  })

  it('passes a partial domain on as it is', async () => {
    const typedData: InjectiveTypedData = {
      ...TYPED_DATA,
      types: {
        ...TYPED_DATA.types,
        EIP712Domain: [{ name: 'name', type: 'string' }],
      },
      domain: { name: 'TrueCurrent' },
    }
    const account = localAccount(vi.fn(async () => EIP712_V2_SIGNATURE))
    const client = walletClient({
      signTypedData: vi.fn(async () => EIP712_V2_SIGNATURE),
    })

    await fromViem(account).signTypedData(typedData)
    await fromViem(client).signTypedData(typedData)

    expect(account.signTypedData).toHaveBeenCalledExactlyOnceWith(typedData)
    expect(client.signTypedData).toHaveBeenCalledExactlyOnceWith({
      ...typedData,
      account: client.account,
    })
  })

  it('signs with a wallet client, passing its account on', async () => {
    const account = localAccount()
    const signTypedData = vi.fn(async (): Promise<Hex> => EIP712_V2_SIGNATURE)
    const signer = fromViem(walletClient({ account, signTypedData }), {
      eip712Version: 'v1',
    })

    expect(signer.eip712Version).toBe('v1')
    expect(await signer.signTypedData(TYPED_DATA)).toBe(EIP712_V2_SIGNATURE)
    expect(signTypedData).toHaveBeenCalledExactlyOnceWith({
      ...TYPED_DATA,
      account,
    })
    expect(signTypedData.mock.calls).toMatchObject([
      [
        {
          types: {
            EIP712Domain: expect.arrayContaining([
              { name: 'salt', type: 'string' },
            ]),
          },
        },
      ],
    ])
  })

  it.each([
    ['an object', { address: ETH_ADDRESS }],
    ['a string', ETH_ADDRESS],
  ] as const)('prefers an account that is %s', async (_, account) => {
    const getAddresses = vi.fn(async () => [OTHER_ETH_ADDRESS] as const)
    const signer = fromViem(walletClient({ account, getAddresses }))

    expect(await signer.getAddress()).toBe(ETH_ADDRESS)
    expect(getAddresses).not.toHaveBeenCalled()
  })

  it('falls back to the first address', async () => {
    const signTypedData = vi.fn(async (): Promise<Hex> => EIP712_V2_SIGNATURE)
    const signer = fromViem(
      walletClient({
        signTypedData,
        account: undefined,
        getAddresses: async () => [ETH_ADDRESS, OTHER_ETH_ADDRESS],
      }),
    )

    expect(await signer.getAddress()).toBe(ETH_ADDRESS)

    await signer.signTypedData(TYPED_DATA)

    expect(signTypedData).toHaveBeenCalledWith({
      ...TYPED_DATA,
      account: ETH_ADDRESS,
    })
  })

  it('throws when there is no address', async () => {
    const withoutAccounts = fromViem(
      walletClient({ account: undefined, getAddresses: async () => [] }),
    )
    const withoutGetter = fromViem(walletClient({ account: undefined }))

    await expect(withoutAccounts.getAddress()).rejects.toThrow(SignerError)
    await expect(withoutGetter.getAddress()).rejects.toThrow(SignerError)
    await expect(withoutGetter.signTypedData(TYPED_DATA)).rejects.toThrow(
      SignerError,
    )
  })

  it('reports the chain the wallet is on', async () => {
    const chain = { id: 1 }
    const connected = fromViem(
      walletClient({ chain, getChainId: async () => 1776 }),
    )

    expect(await connected.getChainId?.()).toBe(1776)
    expect(await fromViem(walletClient({ chain })).getChainId?.()).toBe(1)
    expect(fromViem(walletClient()).getChainId).toBeUndefined()
  })

  it('accepts wrapped functions', async () => {
    const signTypedData = async (...args: unknown[]): Promise<Hex> => {
      expect(args).toHaveLength(1)

      return EIP712_V2_SIGNATURE
    }

    expect(signTypedData).toHaveLength(0)

    for (const input of [
      localAccount(signTypedData),
      walletClient({ signTypedData }),
    ]) {
      const signer = fromViem(input)

      expect(await signer.getAddress()).toBe(ETH_ADDRESS)
      expect(await signer.signTypedData(TYPED_DATA)).toBe(EIP712_V2_SIGNATURE)
    }
  })

  it.each([
    ['code', { code: 4001, message: 'Nope' }],
    ['WalletConnect code', { code: 5000, message: 'Nope' }],
    ['name', Object.assign(new Error(), { name: 'UserRejectedRequestError' })],
    ['message', new Error('MetaMask: User denied message signature.')],
    ['string', 'Rejected by the user'],
    ['cause', new Error('Failed', { cause: { code: 4001 } })],
  ])('recognizes a rejection by its %s', async (_, cause) => {
    const signTypedData = throwing(cause)

    for (const input of [
      localAccount(signTypedData),
      walletClient({ signTypedData }),
    ]) {
      const error = await catchError(() =>
        fromViem(input).signTypedData(TYPED_DATA),
      )

      expect(error).toBeInstanceOf(UserRejectedError)
      expect(error).toMatchObject({ cause })
    }
  })

  it('maps other failures', async () => {
    const cause = new Error('Internal JSON-RPC error')
    const signer = fromViem(
      walletClient({
        account: undefined,
        getChainId: throwing(cause),
        getAddresses: throwing(cause),
        signTypedData: throwing(cause),
      }),
    )

    for (const run of [
      () => signer.getAddress(),
      () => signer.getChainId?.(),
      () => signer.signTypedData(TYPED_DATA),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(SignerError)
      expect(error).not.toBeInstanceOf(UserRejectedError)
      expect(error).toMatchObject({ cause, message: cause.message })
    }
  })

  it('stops at a circular cause', async () => {
    const cause = new Error('Loop')

    cause.cause = cause

    const error = await catchError(() =>
      fromViem(localAccount(throwing(cause))).signTypedData(TYPED_DATA),
    )

    expect(error).toMatchObject({ cause, name: 'SignerError' })
  })
})

const SIGNATURE = hexToBytes(DIRECT_SIGNATURE)

const getAccounts = async (): Promise<CosmosAccountData[]> => [
  { address: ADDRESS, algo: 'ethsecp256k1', pubkey: hexToBytes(PUB_KEY) },
]

const directSigner = (
  signature: CosmosSignatureLike = SIGNATURE,
): OfflineDirectSignerLike => ({
  getAccounts,
  signDirect: async (_, signed) => ({ signed, signature }),
})

const aminoSigner = (
  signature: CosmosSignatureLike = SIGNATURE,
): OfflineAminoSignerLike => ({
  getAccounts,
  signAmino: async (_, signed) => ({ signed, signature }),
})

const SIGNATURE_FORMS: [string, CosmosSignatureLike][] = [
  ['bytes', SIGNATURE],
  ['base64', base64.encode(SIGNATURE)],
  ['a StdSignature', { signature: base64.encode(SIGNATURE) }],
  ['a StdSignature with bytes', { signature: SIGNATURE }],
]

describe('fromOfflineSigner', () => {
  it('wraps a direct signer', async () => {
    const signer = fromOfflineSigner(directSigner())
    const { address, pubKey } = await signer.getAccount()

    expectTypeOf(signer).toEqualTypeOf<CosmosDirectSigner>()
    expect(signer.type).toBe('cosmos-direct')
    expect(address).toBe(ADDRESS)
    expect(bytesToHex(pubKey)).toBe(PUB_KEY)
  })

  it('wraps an amino signer', async () => {
    const signer = fromOfflineSigner(aminoSigner())
    const { address, pubKey } = await signer.getAccount()

    expectTypeOf(signer).toEqualTypeOf<CosmosAminoSigner>()
    expect(signer.type).toBe('cosmos-amino')
    expect(address).toBe(ADDRESS)
    expect(bytesToHex(pubKey)).toBe(PUB_KEY)
  })

  it.each(['direct', 'amino'] as const)(
    'forwards signArbitrary in %s mode',
    async (mode) => {
      const wallet = {
        ...directSigner(),
        ...aminoSigner(),
        signature: 'c2lnbmF0dXJl',
        signArbitrary: vi.fn(async function (this: {
          readonly signature: string
        }) {
          return { signature: this.signature }
        }),
      }
      const signer = fromOfflineSigner(wallet, { mode })

      expect(await signer.signArbitrary?.('injective-1', ADDRESS, 'text')).toBe(
        'c2lnbmF0dXJl',
      )
      expect(wallet.signArbitrary).toHaveBeenCalledExactlyOnceWith(
        'injective-1',
        ADDRESS,
        'text',
      )
    },
  )

  it('has no signArbitrary when the wallet has none', () => {
    for (const signer of [directSigner(), aminoSigner()]) {
      expect(fromOfflineSigner(signer)).not.toHaveProperty('signArbitrary')
    }
  })

  it('prefers direct unless told otherwise', () => {
    const dual = { ...directSigner(), ...aminoSigner() }
    const amino = fromOfflineSigner(dual, { mode: 'amino' })

    expectTypeOf(fromOfflineSigner(dual)).toEqualTypeOf<CosmosDirectSigner>()
    expectTypeOf(amino).toEqualTypeOf<CosmosAminoSigner>()
    expect(fromOfflineSigner(dual).type).toBe('cosmos-direct')
    expect(fromOfflineSigner(dual, { mode: 'direct' }).type).toBe(
      'cosmos-direct',
    )
    expect(amino.type).toBe('cosmos-amino')
  })

  it('throws when the mode is not supported', () => {
    expect(() => fromOfflineSigner(directSigner(), { mode: 'amino' })).toThrow(
      SignerError,
    )
    expect(() => fromOfflineSigner(aminoSigner(), { mode: 'direct' })).toThrow(
      SignerError,
    )
  })

  it.each(SIGNATURE_FORMS)('accepts signatures as %s', async (_, form) => {
    const direct = await fromOfflineSigner(directSigner(form)).signDirect(
      ADDRESS,
      SIGN_DOC,
    )
    const amino = await fromOfflineSigner(aminoSigner(form)).signAmino(
      ADDRESS,
      STD_SIGN_DOC,
    )

    expect(direct).toEqual({ signed: SIGN_DOC, signature: SIGNATURE })
    expect(amino).toEqual({ signed: STD_SIGN_DOC, signature: SIGNATURE })
  })

  it('returns what the wallet signed, not what was requested', async () => {
    const bodyBytes = new Uint8Array([1])
    const signer = fromOfflineSigner({
      getAccounts,
      signDirect: async (_, signDoc) => ({
        signature: SIGNATURE,
        // Keplr may return a `Long`.
        signed: {
          ...signDoc,
          bodyBytes,
          accountNumber: { toString: () => '43' },
        },
      }),
    })
    const { signed } = await signer.signDirect(ADDRESS, SIGN_DOC)

    expect(signed).toEqual({ ...SIGN_DOC, bodyBytes, accountNumber: 43n })
  })

  it.each([
    ['message', new Error('Request rejected')],
    ['code', { code: 4001, message: 'Nope' }],
  ])('recognizes a rejection by its %s', async (_, cause) => {
    const reject = throwing(cause)
    const direct = fromOfflineSigner({
      getAccounts,
      signDirect: reject,
      signArbitrary: reject,
    })
    const amino = fromOfflineSigner({
      getAccounts,
      signAmino: reject,
      signArbitrary: reject,
    })

    for (const run of [
      () => direct.signDirect(ADDRESS, SIGN_DOC),
      () => amino.signAmino(ADDRESS, STD_SIGN_DOC),
      () => direct.signArbitrary?.('injective-1', ADDRESS, 'text'),
      () => amino.signArbitrary?.('injective-1', ADDRESS, 'text'),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(UserRejectedError)
      expect(error).toMatchObject({ cause })
    }
  })

  it('maps other failures', async () => {
    const cause = new Error('Key is locked')
    const signer = fromOfflineSigner({
      ...directSigner('not base64!'),
      getAccounts: throwing(cause),
    })
    const empty = fromOfflineSigner({
      ...directSigner(),
      getAccounts: async () => [],
    })
    const error = await catchError(() => signer.getAccount())

    expect(error).toMatchObject({ cause, name: 'SignerError' })
    await expect(empty.getAccount()).rejects.toThrow(SignerError)
    await expect(signer.signDirect(ADDRESS, SIGN_DOC)).rejects.toThrow(
      SignerError,
    )
  })
})
