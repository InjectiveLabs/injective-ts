import { keccak256 } from 'viem'
import { runInNewContext } from 'node:vm'
import { randomBytes } from 'node:crypto'
import { Wallet, HDNodeWallet } from 'ethers'
import { Address } from './Address.js'
import { PublicKey } from './PublicKey.js'
import { PrivateKey } from './PrivateKey.js'
import { DEFAULT_DERIVATION_PATH } from '../../utils/index.js'
import { hexToUint8Array, uint8ArrayToHex } from '../../utils/encoding.js'

const legacy = {
  fromMnemonic: (words: string, path = DEFAULT_DERIVATION_PATH) =>
    new Wallet(HDNodeWallet.fromPhrase(words, undefined, path).privateKey),
  fromPrivateKey: (key: string) => new Wallet(key),
  fromHex: (key: string | Uint8Array) => {
    const isString = typeof key === 'string'
    const hex = isString && key.startsWith('0x') ? key.slice(2) : key

    return new Wallet(
      uint8ArrayToHex(
        isString ? hexToUint8Array(hex.toString()) : (key as Uint8Array),
      ),
    )
  },
  sign: (wallet: Wallet, bytes: Uint8Array) => {
    const { r, s } = wallet.signingKey.sign(keccak256(bytes))

    return hexToUint8Array(r + s.slice(2))
  },
  signHashed: (wallet: Wallet, bytes: Uint8Array) => {
    const { r, s } = wallet.signingKey.sign(bytes)

    return hexToUint8Array(r + s.slice(2))
  },
}

type Outcome = Record<string, unknown>

// Error class, code and argument: never message text (ethers' messages embed its version).
const outcome = (fn: () => Outcome): Outcome => {
  try {
    return fn()
  } catch (error: any) {
    return {
      error: error.constructor.name,
      code: error.code,
      argument: error.argument,
    }
  }
}

const describeKey = (privateKey: PrivateKey): Outcome => ({
  privateKey: privateKey.toPrivateKeyHex(),
  address: privateKey.toHex(),
  bech32: privateKey.toBech32(),
  publicKey: privateKey.toPublicKey().toBase64(),
})

const describeWallet = (wallet: Wallet): Outcome => ({
  privateKey: wallet.privateKey,
  address: wallet.address,
  bech32: Address.fromHex(wallet.address).toBech32(),
  publicKey: PublicKey.fromPrivateKeyHex(wallet.privateKey).toBase64(),
})

const key = 'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3'
const curveOrder =
  'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'
const keys: Record<string, string> = {
  lowercase: key,
  '0x prefix': `0x${key}`,
  uppercase: key.toUpperCase(),
  '0x uppercase': `0x${key.toUpperCase()}`,
  '0X prefix': `0X${key}`,
  '31 bytes': key.slice(2),
  '33 bytes': `${key}00`,
  'non-hex': `zz${key.slice(2)}`,
  'odd length': key.slice(1),
  empty: '',
  zero: '0'.repeat(64),
  'curve order n': curveOrder,
  'n + 1': `${curveOrder.slice(0, -1)}2`,
}

const words =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const mnemonics: Record<string, string> = {
  canonical: words,
  uppercase: words.toUpperCase(),
  'mixed case': words.replace(/abandon/g, 'AbAnDoN'),
  tabs: words.replace(/ /g, '\t'),
  newlines: words.replace(/ /g, '\n'),
  'double spaces': words.replace(/ /g, '  '),
  '24 words': 'zoo '.repeat(23) + 'vote',
  'leading space': ` ${words}`,
  'trailing space': `${words} `,
  'bad checksum': words.replace(/about$/, 'abandon'),
  '11 words': words.split(' ').slice(1).join(' '),
  'unknown word': words.replace(/about$/, 'xyzzy'),
}

const paths = [
  DEFAULT_DERIVATION_PATH,
  "m/44'/60'/0'/0/1",
  "m/44'/118'/0'/0/0",
  "44'/60'/0'/0/0",
  'm',
  'm/44h/60h/0h/0/0',
  "M/44'/60'/0'/0/0",
  "m/2147483648'/0",
  '',
]

describe('PrivateKey matches the ethers implementation it replaced', () => {
  it.each(Object.entries(keys))('fromPrivateKey: %s', (_, input) => {
    expect(
      outcome(() => describeKey(PrivateKey.fromPrivateKey(input))),
    ).toEqual(outcome(() => describeWallet(legacy.fromPrivateKey(input))))
  })

  it.each(Object.entries(keys))('fromHex: %s', (_, input) => {
    expect(outcome(() => describeKey(PrivateKey.fromHex(input)))).toEqual(
      outcome(() => describeWallet(legacy.fromHex(input))),
    )
  })

  // ethers rejected invalid keys in the constructor, not on first use.
  it.each(Object.entries(keys))(
    'constructing fails or succeeds like ethers: %s',
    (_, input) => {
      expect(outcome(() => (PrivateKey.fromPrivateKey(input), {}))).toEqual(
        outcome(() => (legacy.fromPrivateKey(input), {})),
      )
      expect(outcome(() => (PrivateKey.fromHex(input), {}))).toEqual(
        outcome(() => (legacy.fromHex(input), {})),
      )
    },
  )

  it('fromHex: Uint8Array', () => {
    const bytes = hexToUint8Array(key)

    expect(describeKey(PrivateKey.fromHex(bytes))).toEqual(
      describeWallet(legacy.fromHex(bytes)),
    )
  })

  it.each(Object.entries(mnemonics))('fromMnemonic: %s', (_, input) => {
    expect(outcome(() => describeKey(PrivateKey.fromMnemonic(input)))).toEqual(
      outcome(() => describeWallet(legacy.fromMnemonic(input))),
    )
  })

  it.each(paths)('fromMnemonic path %j', (path) => {
    expect(
      outcome(() => describeKey(PrivateKey.fromMnemonic(words, path))),
    ).toEqual(outcome(() => describeWallet(legacy.fromMnemonic(words, path))))
  })

  it('sign and signHashed match ethers over random keys and inputs', () => {
    for (let i = 0; i < 50; i++) {
      const privateKeyHex = uint8ArrayToHex(randomBytes(32))
      const privateKey = PrivateKey.fromHex(privateKeyHex)
      const wallet = legacy.fromHex(privateKeyHex)
      const message = randomBytes(1 + (i % 64))
      const digest = randomBytes(32)

      expect(privateKey.sign(message)).toEqual(legacy.sign(wallet, message))
      expect(privateKey.signHashed(digest)).toEqual(
        legacy.signHashed(wallet, digest),
      )
    }
  })

  it.each([0, 31, 33, 64])(
    'signHashed rejects a %i-byte digest like ethers',
    (length) => {
      const digest = new Uint8Array(length)
      const wallet = legacy.fromHex(key)

      expect(
        outcome(() => ({
          signature: PrivateKey.fromHex(key).signHashed(digest),
        })),
      ).toEqual(
        outcome(() => ({ signature: legacy.signHashed(wallet, digest) })),
      )
    },
  )
})

describe('PrivateKey inputs ethers accepted', () => {
  it('signHashed accepts a 0x hex digest and signs it like ethers', () => {
    const digest = `0x${'ab'.repeat(32)}`
    const wallet = legacy.fromHex(key)

    expect(
      PrivateKey.fromHex(key).signHashed(digest as unknown as Uint8Array),
    ).toEqual(legacy.signHashed(wallet, digest as unknown as Uint8Array))
  })

  it.each(['ab'.repeat(32), `0x${'ab'.repeat(31)}`, '0xzz'])(
    'signHashed rejects the hex digest %s like ethers',
    (digest) => {
      const wallet = legacy.fromHex(key)
      const bytes = digest as unknown as Uint8Array

      expect(
        outcome(() => ({
          signature: PrivateKey.fromHex(key).signHashed(bytes),
        })),
      ).toEqual(
        outcome(() => ({ signature: legacy.signHashed(wallet, bytes) })),
      )
    },
  )

  it('fromMnemonic treats a null path as the default path', () => {
    const words = 'test test test test test test test test test test test junk'

    expect(
      PrivateKey.fromMnemonic(words, null as unknown as string).toHex(),
    ).toBe(PrivateKey.fromMnemonic(words).toHex())
  })
})

describe('PrivateKey inputs ethers rejected', () => {
  const wrongTypes: Array<[string, unknown]> = [
    ['null', null],
    ['undefined', undefined],
    ['a number', 1],
    ['an object', {}],
    ['a number array', Array.from({ length: 32 }, () => 1)],
    ['a 32-byte Uint8Array', new Uint8Array(32).fill(1)],
    ['a Uint16Array', new Uint16Array(16)],
    ['a DataView', new DataView(new ArrayBuffer(32))],
    ['a Uint8Array from another realm', runInNewContext('new Uint8Array(32)')],
  ]

  it.each(wrongTypes)('fromPrivateKey rejects %s like ethers', (_, input) => {
    expect(
      outcome(() => describeKey(PrivateKey.fromPrivateKey(input as string))),
    ).toEqual(
      outcome(() => describeWallet(legacy.fromPrivateKey(input as string))),
    )
  })

  it.each(wrongTypes.filter(([name]) => name !== 'a 32-byte Uint8Array'))(
    'signHashed rejects %s like ethers',
    (_, input) => {
      const wallet = legacy.fromHex(key)

      expect(
        outcome(() => ({
          signature: PrivateKey.fromHex(key).signHashed(input as Uint8Array),
        })),
      ).toEqual(
        outcome(() => ({
          signature: legacy.signHashed(wallet, input as Uint8Array),
        })),
      )
    },
  )

  it.each([
    ['zero', '0'.repeat(64)],
    ['the curve order n', curveOrder],
    ['2^256 - 1', 'f'.repeat(64)],
  ])(
    "an out-of-range key (%s) throws ethers' error, without the value",
    (_, input) => {
      const thrown = (fn: () => unknown) => {
        try {
          fn()
        } catch (error: any) {
          return error
        }

        throw new Error('did not throw')
      }
      const error = thrown(() => PrivateKey.fromHex(input))

      expect(error.message).toBe(thrown(() => legacy.fromHex(input)).message)
      // noble's own error printed the value in decimal (78 digits for these inputs).
      expect(error.message).not.toMatch(/\d{20}/)
      expect(error.message.toLowerCase()).not.toContain(input.slice(0, 16))
    },
  )
})

describe('PrivateKey recorded vectors', () => {
  it('derives the recorded keys', () => {
    expect(describeKey(PrivateKey.fromHex(key))).toMatchInlineSnapshot(`
      {
        "address": "0xbdAEdEc95d563Fb05240d6e01821008454c24C36",
        "bech32": "inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r",
        "privateKey": "0xf9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3",
        "publicKey": "A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT",
      }
    `)
    expect(describeKey(PrivateKey.fromMnemonic(words))).toMatchInlineSnapshot(`
      {
        "address": "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
        "bech32": "inj1npvwllfr9dqr8erajqqr6s0vxnk2ak55re90dz",
        "privateKey": "0x1ab42cc412b618bdea3a599e3c9bae199ebf030895b039e9db1e30dafb12b727",
        "publicKey": "Ajewu3qCiNOO1JpSS13JjP8+tcqCTJ+dwN/bPZzWAPKZ",
      }
    `)
    expect(describeKey(PrivateKey.fromMnemonic(words, "m/44'/118'/0'/0/0")))
      .toMatchInlineSnapshot(`
      {
        "address": "0x7C1B02B575545d4F24243C229bC9a5ef1649b346",
        "bech32": "inj10sds9dt423w57fpy8s3fhjd9autynv6xqltw6w",
        "privateKey": "0xc4a48e2fce1481cd3294b4490f6678090ea98d3d0e5cd984558ab0968741b104",
        "publicKey": "Ak9OKtmcNNYLm6YoPJQxqEGK+GcyEpYfl6d7Y3f80Fti",
      }
    `)
  })

  it('signs to the recorded signatures', () => {
    const privateKey = PrivateKey.fromHex(key)
    const message = new TextEncoder().encode('injective')

    expect(uint8ArrayToHex(privateKey.sign(message))).toMatchInlineSnapshot(
      `"a44202e2fcf0d08b1a4a140b05d8a1951872ce9deb2c3201cfda87b499ffee60563947bd4dc6dec7f79e76130b0fb1ed49adb0743bd1e54cf511094ae674f079"`,
    )
    expect(
      uint8ArrayToHex(
        privateKey.signHashed(hexToUint8Array(keccak256(message))),
      ),
    ).toMatchInlineSnapshot(
      `"a44202e2fcf0d08b1a4a140b05d8a1951872ce9deb2c3201cfda87b499ffee60563947bd4dc6dec7f79e76130b0fb1ed49adb0743bd1e54cf511094ae674f079"`,
    )
  })
})
