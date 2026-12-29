import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { fromPrivateKey } from './local.js'
import { createLazySigner } from './lazy.js'
import { signer } from '../actions/signer/index.js'
import { createBaseClient } from '../client/index.js'
import {
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../errors/index.js'
import type { LazySignerOptions } from './lazy.js'
import type {
  Signer,
  TypedData,
  StdSignDoc,
  DigestSigner,
  Eip712Signer,
  SignDocBytes,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const ETH_ADDRESS = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'

const PRIVATE_KEY = '01'.repeat(32)
const OTHER_PRIVATE_KEY = '02'.repeat(32)

const SIGN_DOC: SignDocBytes = {
  accountNumber: 7n,
  chainId: 'injective-1',
  bodyBytes: new Uint8Array([1]),
  authInfoBytes: new Uint8Array([2]),
}
const STD_SIGN_DOC: StdSignDoc = {
  memo: '',
  msgs: [],
  sequence: '1',
  account_number: '7',
  chain_id: 'injective-1',
  fee: { gas: '1', amount: [] },
}
const TYPED_DATA: TypedData = {
  primaryType: 'Login',
  message: { nonce: '1' },
  domain: { name: 'App' },
  types: {
    Login: [{ name: 'nonce', type: 'string' }],
    EIP712Domain: [{ name: 'name', type: 'string' }],
  },
}
const DIGEST = new Uint8Array(32).fill(7)
const SIGNATURE = new Uint8Array(64).fill(9)

const TYPES = ['eip712', 'cosmos-direct', 'cosmos-amino', 'digest'] as const

const unused = () => vi.fn(() => Promise.reject(new Error('Not used')))

const catchError = async (run: () => unknown): Promise<unknown> => {
  try {
    await run()
  } catch (error) {
    return error
  }

  throw new Error('Expected it to throw')
}

describe('createLazySigner', () => {
  it.each([
    ['type', { type: 'other' }],
    ['type', { type: undefined }],
    ['address', { address: 'inj1invalid' }],
    ['address', { address: undefined }],
    ['resolve', { resolve: undefined }],
    ['resolve', { resolve: {} }],
    ['eip712Version', { eip712Version: 'v3' }],
    ['signsForAnyChain', { signsForAnyChain: 'yes' }],
  ])('refuses an invalid `%s` at once: %o', (path, override) => {
    const options = {
      type: 'eip712',
      address: ADDRESS,
      resolve: unused(),
      ...override,
    } as LazySignerOptions

    let error: unknown

    try {
      createLazySigner(options)
    } catch (thrown) {
      error = thrown
    }

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).issues).toMatchObject([{ path }])
  })

  it.each(
    TYPES.flatMap((type) => [
      [type, ADDRESS] as const,
      [type, ETH_ADDRESS] as const,
    ]),
  )(
    'knows the address of a %s signer for %s without resolving it',
    async (type, address) => {
      const resolve = unused()
      const lazy = createLazySigner({
        type,
        address,
        resolve,
      } as LazySignerOptions)
      const client = createBaseClient({ signer: lazy }).extend(signer())

      expect(lazy.type).toBe(type)
      expect(await lazy.getAddress?.()).toBe(
        type === 'eip712' ? ETH_ADDRESS : ADDRESS,
      )
      expect(await client.signer.getAddress()).toBe(ADDRESS)
      expect(resolve).not.toHaveBeenCalled()
    },
  )

  it('has the type of the signer that it stands for', () => {
    const options = { address: ADDRESS, resolve: unused() }

    expectTypeOf(
      createLazySigner({ ...options, type: 'eip712' }),
    ).toEqualTypeOf<Eip712Signer>()
    expectTypeOf(
      createLazySigner({ ...options, type: 'cosmos-direct' }),
    ).toEqualTypeOf<CosmosDirectSigner>()
    expectTypeOf(
      createLazySigner({ ...options, type: 'cosmos-amino' }),
    ).toEqualTypeOf<CosmosAminoSigner>()
    expectTypeOf(
      createLazySigner({ ...options, type: 'digest' }),
    ).toEqualTypeOf<DigestSigner>()
    expectTypeOf(
      createLazySigner({ ...options, type: 'digest' } as LazySignerOptions),
    ).toEqualTypeOf<Signer>()
  })
})

const createWallets = (privateKey = PRIVATE_KEY) => {
  const { getAccount, signDirect } = fromPrivateKey(privateKey)
  const signArbitrary = vi.fn(async () => 'c2lnbmF0dXJl')
  const signAmino = vi.fn(async (_address: string, signed: StdSignDoc) => ({
    signed,
    signature: SIGNATURE,
  }))
  const eip712 = fromPrivateKey(privateKey, { mode: 'eip712' })
  const digest = fromPrivateKey(privateKey, { mode: 'digest' })
  const direct = {
    getAccount,
    signArbitrary,
    type: 'cosmos-direct',
    signDirect: vi.fn(signDirect),
  } satisfies CosmosDirectSigner
  const amino = {
    signAmino,
    getAccount,
    signArbitrary,
    type: 'cosmos-amino',
  } satisfies CosmosAminoSigner

  vi.spyOn(eip712, 'signMessage')
  vi.spyOn(eip712, 'signTypedData')
  vi.spyOn(digest, 'signDigest')

  return { amino, direct, digest, eip712 }
}

describe('a lazy eip712 signer', () => {
  const create = (
    resolve: () => Promise<Eip712Signer>,
    options: { eip712Version?: 'v1' | 'v2'; signsForAnyChain?: boolean } = {},
  ) =>
    createLazySigner({ ...options, resolve, address: ADDRESS, type: 'eip712' })

  it('signs with the resolved signer, which it asks for each time', async () => {
    const { eip712 } = createWallets()
    const resolve = vi.fn(async () => ({
      ...eip712,
      getChainId: async () => 1776,
    }))
    const lazy = create(resolve)

    expect(await lazy.signTypedData(TYPED_DATA)).toBe(
      await eip712.signTypedData(TYPED_DATA),
    )
    expect(await lazy.signMessage!('Sign in')).toBe(
      await eip712.signMessage!('Sign in'),
    )
    expect(await lazy.getPubKey!()).toEqual(await eip712.getPubKey!())
    expect(await lazy.getChainId!()).toBe(1776)
    expect(resolve).toHaveBeenCalledTimes(4)
  })

  it('knows no key and chain that the resolved signer does not know', async () => {
    const { getPubKey: _getPubKey, ...eip712 } = createWallets().eip712
    const lazy = create(async () => eip712)

    expect(await lazy.getPubKey!()).toBeUndefined()
    expect(await lazy.getChainId!()).toBeUndefined()
  })

  it('has no chain when it signs for any', () => {
    const lazy = create(unused(), { signsForAnyChain: true })

    expect(lazy.signsForAnyChain).toBe(true)
    expect(lazy.getChainId).toBeUndefined()
    expect(create(unused()).signsForAnyChain).toBeUndefined()
  })

  it('needs a resolved signer that signs messages', async () => {
    const { signMessage: _signMessage, ...eip712 } = createWallets().eip712
    const error = await catchError(() =>
      create(async () => eip712).signMessage!('Sign in'),
    )

    expect(error).toBeInstanceOf(SignerError)
    expect(String(error)).toContain('`signMessage`')
  })

  it.each([
    ['v1', 'v2'],
    ['v2', 'v1'],
    ['v1', undefined],
    [undefined, 'v1'],
  ] as const)(
    'refuses to sign as %s with a signer of %s',
    async (eip712Version, resolvedVersion) => {
      const { eip712 } = createWallets()
      const lazy = create(
        async () => ({ ...eip712, eip712Version: resolvedVersion }),
        { eip712Version },
      )

      const error = await catchError(() => lazy.signTypedData(TYPED_DATA))

      expect(error).toBeInstanceOf(SignerError)
      expect(eip712.signTypedData).not.toHaveBeenCalled()
    },
  )

  it('takes a resolved signer without a version as v2', async () => {
    const { eip712 } = createWallets()
    const lazy = create(async () => ({ ...eip712, eip712Version: undefined }))

    expect(lazy.eip712Version).toBe('v2')
    expect(await lazy.signTypedData(TYPED_DATA)).toMatch(/^0x/)
    expect(create(unused(), { eip712Version: 'v1' }).eip712Version).toBe('v1')
  })
})

describe('a lazy Cosmos signer', () => {
  it('signs directly with the resolved signer', async () => {
    const { direct } = createWallets()
    const lazy = createLazySigner({
      address: ADDRESS,
      type: 'cosmos-direct',
      resolve: async () => direct,
    })

    expect(await lazy.getAccount()).toEqual(await direct.getAccount())
    expect(await lazy.signDirect(ADDRESS, SIGN_DOC)).toEqual(
      await direct.signDirect(ADDRESS, SIGN_DOC),
    )
    expect(await lazy.signArbitrary!('injective-1', ADDRESS, 'Hi')).toBe(
      'c2lnbmF0dXJl',
    )
    expect(direct.signArbitrary).toHaveBeenCalledWith(
      'injective-1',
      ADDRESS,
      'Hi',
    )
  })

  it('signs Amino with the resolved signer', async () => {
    const { amino } = createWallets()
    const lazy = createLazySigner({
      address: ADDRESS,
      type: 'cosmos-amino',
      resolve: async () => amino,
    })

    expect(await lazy.getAccount()).toEqual(await amino.getAccount())
    expect(await lazy.signAmino(ADDRESS, STD_SIGN_DOC)).toEqual({
      signed: STD_SIGN_DOC,
      signature: SIGNATURE,
    })
    expect(amino.signAmino).toHaveBeenCalledWith(ADDRESS, STD_SIGN_DOC)
    expect(await lazy.signArbitrary!('injective-1', ADDRESS, 'Hi')).toBe(
      'c2lnbmF0dXJl',
    )
  })

  it('signs a digest with the resolved signer', async () => {
    const { digest } = createWallets()
    const lazy = createLazySigner({
      type: 'digest',
      address: ADDRESS,
      resolve: async () => digest,
    })

    expect(await lazy.getAccount()).toEqual(await digest.getAccount())
    expect(await lazy.signDigest(DIGEST)).toEqual(
      await digest.signDigest(DIGEST),
    )
  })

  it.each(['cosmos-direct', 'cosmos-amino'] as const)(
    'needs a resolved %s signer that signs texts',
    async (type) => {
      const { amino, direct } = createWallets()
      const wallet = type === 'cosmos-direct' ? direct : amino
      const lazy = createLazySigner({
        type,
        address: ADDRESS,
        resolve: async () => ({ ...wallet, signArbitrary: undefined }),
      } as unknown as LazySignerOptions) as CosmosDirectSigner

      const error = await catchError(() =>
        lazy.signArbitrary!('injective-1', ADDRESS, 'Hi'),
      )

      expect(error).toBeInstanceOf(SignerError)
      expect(String(error)).toContain('`signArbitrary`')
    },
  )
})

/** Every request that needs the wallet, by the type of the signer. */
const REQUESTS = [
  ['eip712', 'signTypedData', [TYPED_DATA]],
  ['eip712', 'signMessage', ['Sign in']],
  ['eip712', 'getPubKey', []],
  ['eip712', 'getChainId', []],
  ['cosmos-direct', 'getAccount', []],
  ['cosmos-direct', 'signDirect', [ADDRESS, SIGN_DOC]],
  ['cosmos-direct', 'signArbitrary', ['injective-1', ADDRESS, 'Hi']],
  ['cosmos-amino', 'getAccount', []],
  ['cosmos-amino', 'signAmino', [ADDRESS, STD_SIGN_DOC]],
  ['cosmos-amino', 'signArbitrary', ['injective-1', ADDRESS, 'Hi']],
  ['digest', 'getAccount', []],
  ['digest', 'signDigest', [DIGEST]],
] as const

describe.each(REQUESTS)('%s: %s', (type, method, args) => {
  const pickWallet = (privateKey?: string): Signer => {
    const { amino, direct, digest, eip712 } = createWallets(privateKey)

    return {
      digest,
      'cosmos-amino': amino,
      'cosmos-direct': direct,
      eip712: { ...eip712, getChainId: async () => 1776 },
    }[type]
  }

  const connect = (resolve: () => Promise<unknown>) => {
    const lazy = createLazySigner({
      type,
      resolve,
      address: ADDRESS,
    } as LazySignerOptions)

    return () => (lazy as any)[method](...args) as Promise<unknown>
  }

  it('refuses a wallet with another account', async () => {
    const wallet = pickWallet(OTHER_PRIVATE_KEY)
    const request = vi.fn()
    const error = await catchError(
      connect(async () =>
        method === 'getAccount' ? wallet : { ...wallet, [method]: request },
      ),
    )

    expect(error).toBeInstanceOf(AccountMismatchError)
    expect(error).toMatchObject({ expectedAddress: ADDRESS })
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing', () => undefined],
    ['a text', () => 'signer'],
    ['another type', () => ({ ...pickWallet(), type: 'other' })],
  ])('refuses %s as a signer', async (_name, getWallet) => {
    const error = await catchError(connect(async () => getWallet()))

    expect(error).toBeInstanceOf(SignerError)
    expect(String(error)).toContain(type)
  })

  it('tries again after a failure, and maps it', async () => {
    const locked = new Error('The wallet is locked')
    const timedOut = new GrpcTransportError('Too slow', { code: 'CANCELLED' })
    const resolve = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(locked)
      .mockRejectedValueOnce({ code: 4001 })
      .mockRejectedValueOnce(timedOut)
      .mockImplementationOnce(() => {
        throw locked
      })
      .mockResolvedValueOnce(pickWallet(OTHER_PRIVATE_KEY))
      .mockResolvedValue(pickWallet())
    const request = connect(resolve)

    const error = await catchError(request)

    expect(error).toBeInstanceOf(SignerError)
    expect(error).toMatchObject({ cause: locked, message: locked.message })
    expect(await catchError(request)).toBeInstanceOf(UserRejectedError)
    expect(await catchError(request)).toBe(timedOut)
    expect(await catchError(request)).toBeInstanceOf(SignerError)
    expect(await catchError(request)).toBeInstanceOf(AccountMismatchError)
    expect(await request()).toBeDefined()
  })

  it('maps a rejection of the resolved signer', async () => {
    const reject = () => Promise.reject({ code: 4001 })
    const error = await catchError(
      connect(async () => ({ ...pickWallet(), [method]: reject })),
    )

    expect(error).toBeInstanceOf(UserRejectedError)
  })
})
