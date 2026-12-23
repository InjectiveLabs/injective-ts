import { runInNewContext } from 'node:vm'
import { PrivateKey } from './PrivateKey.js'
import { hexToUint8Array, uint8ArrayToHex } from '../../utils/encoding.js'

// Values recorded from ethers 6.17, which PrivateKey used before.
const key = 'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3'
const address = '0xbdAEdEc95d563Fb05240d6e01821008454c24C36'
const publicKey =
  '035ddc4d5642b9383e2f087b2ee88b7207f6286ebc9f310e9df1406eccc2c31813'
const curveOrder =
  'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'
const words =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('PrivateKey from a hex key', () => {
  it.each([key, `0x${key}`, key.toUpperCase(), `0x${key.toUpperCase()}`])(
    'derives the address and public key from %s',
    (input) => {
      for (const privateKey of [
        PrivateKey.fromHex(input),
        PrivateKey.fromPrivateKey(input),
      ]) {
        expect(privateKey.toHex()).toBe(address)
        expect(privateKey.toPublicKey().toHex()).toBe(publicKey)
        expect(privateKey.toPrivateKeyHex()).toBe(`0x${key}`)
      }
    },
  )

  it('accepts the key as bytes', () => {
    expect(PrivateKey.fromHex(hexToUint8Array(key)).toHex()).toBe(address)
  })

  it.each([
    ['31 bytes', key.slice(2)],
    ['33 bytes', `${key}00`],
    ['non-hex', `zz${key.slice(2)}`],
    ['odd length', key.slice(1)],
    ['empty', ''],
  ])('rejects a %s key without printing it', (_, input) => {
    expect(() => PrivateKey.fromHex(input)).toThrow(TypeError)

    try {
      PrivateKey.fromHex(input)
    } catch (error: any) {
      expect(error.message).not.toContain(key.slice(4, 20))
    }
  })

  it.each([
    ['null', null],
    ['a number', 1],
    ['an object', {}],
    ['a number array', Array.from({ length: 32 }, () => 1)],
    ['a Uint8Array', new Uint8Array(32).fill(1)],
  ])('fromPrivateKey rejects %s', (_, input) => {
    expect(() => PrivateKey.fromPrivateKey(input as string)).toThrow(TypeError)
  })

  it.each([
    ['zero', '0'.repeat(64)],
    ['the curve order n', curveOrder],
    ['2^256 - 1', 'f'.repeat(64)],
  ])('rejects an out-of-range key (%s) without the value', (_, input) => {
    expect(() => PrivateKey.fromHex(input)).toThrow(
      /^Expected valid bigint: 0 < bigint < curve\.n$/,
    )
  })
})

describe('PrivateKey from a mnemonic', () => {
  it.each([
    [
      'the default path',
      words,
      undefined,
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    ],
    [
      "m/44'/60'/0'/0/1",
      words,
      "m/44'/60'/0'/0/1",
      '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0',
    ],
    [
      "m/44'/118'/0'/0/0",
      words,
      "m/44'/118'/0'/0/0",
      '0x7C1B02B575545d4F24243C229bC9a5ef1649b346',
    ],
    [
      'a path without m/',
      words,
      "44'/60'/0'/0/0",
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    ],
    ['the root path', words, 'm', '0xa8E070649A1D98651D281FdD428BD3EeC0d279e0'],
    [
      '24 words',
      `${'zoo '.repeat(23)}vote`,
      undefined,
      '0x1959f5f4979c5Cd87D5CB75c678c770515cb5E0E',
    ],
    [
      'upper case words',
      words.toUpperCase(),
      undefined,
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    ],
    [
      'tabs between words',
      words.replace(/ /g, '\t'),
      undefined,
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    ],
  ])('derives %s', (_, phrase, path, expected) => {
    expect(PrivateKey.fromMnemonic(phrase, path).toHex()).toBe(expected)
  })

  it('treats a null path as the default path', () => {
    expect(
      PrivateKey.fromMnemonic(words, null as unknown as string).toHex(),
    ).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94')
  })

  it.each([
    ['a bad checksum', words.replace(/about$/, 'abandon')],
    ['11 words', words.split(' ').slice(1).join(' ')],
    ['an unknown word', words.replace(/about$/, 'xyzzy')],
  ])('rejects %s', (_, phrase) => {
    expect(() => PrivateKey.fromMnemonic(phrase)).toThrow(/invalid mnemonic/)
  })

  it.each(['m/44h/60h/0h/0/0', "m/2147483648'/0", ''])(
    'rejects the path %j',
    (path) => {
      expect(() => PrivateKey.fromMnemonic(words, path)).toThrow()
    },
  )
})

describe('PrivateKey signing', () => {
  const privateKey = PrivateKey.fromHex(key)
  const digest = `0x${'ab'.repeat(32)}`

  it('signs the keccak256 hash of a message', () => {
    const expected =
      'a9687d87721d4cbd88010bba47287aa3ad14e1a15903675d875350f85a9470f066a40913d891f82fb79d0451e4df1ef55b58e7f8f5cb150cf4a5276351e0e72c'

    expect(
      uint8ArrayToHex(
        privateKey.sign(new TextEncoder().encode('hello injective')),
      ),
    ).toBe(expected)
    expect(
      uint8ArrayToHex(
        privateKey.signEcda(new TextEncoder().encode('hello injective')),
      ),
    ).toBe(expected)
  })

  it('signs a digest given as bytes or 0x hex', () => {
    const expected =
      '9916977a00b16e312761ebd4de7cd488ea6e4f2c0997297bb45d0ee2536101027f4126220821b6408a573e48af52f49edb2c659ff7534d3c07739da1876c7ab1'

    expect(
      uint8ArrayToHex(privateKey.signHashed(hexToUint8Array(digest))),
    ).toBe(expected)
    expect(
      uint8ArrayToHex(privateKey.signHashed(digest as unknown as Uint8Array)),
    ).toBe(expected)
  })

  it.each([0, 31, 33, 64])('signHashed rejects a %i-byte digest', (length) => {
    expect(() => privateKey.signHashed(new Uint8Array(length))).toThrow(
      /invalid digest length/,
    )
  })

  it.each([
    ['hex without 0x', 'ab'.repeat(32)],
    ['31-byte hex', `0x${'ab'.repeat(31)}`],
    ['non-hex', '0xzz'],
    ['null', null],
    ['a number array', Array.from({ length: 32 }, () => 1)],
    ['a Uint16Array', new Uint16Array(16)],
    ['a Uint8Array from another realm', runInNewContext('new Uint8Array(32)')],
  ])('signHashed rejects %s', (_, input) => {
    expect(() => privateKey.signHashed(input as Uint8Array)).toThrow(TypeError)
  })
})
