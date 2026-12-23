import { PublicKey } from './PublicKey.js'

const privateKey =
  'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3'

describe('PublicKey', () => {
  // The hex decoder's and noble's own errors print the key (noble as a decimal number).
  it.each([
    `${privateKey}\n`,
    `zz${privateKey.slice(2)}`,
    privateKey.slice(1),
    '0'.repeat(64),
    'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
    new Uint8Array(32),
  ])('keeps a rejected private key out of the error: %#', (input) => {
    expect(() => PublicKey.fromPrivateKeyHex(input)).toThrow(
      /^invalid private key$/,
    )
  })

  it('returns the correct PublicKey is derived from a private key', () => {
    const publicKey = PublicKey.fromPrivateKeyHex(privateKey)

    expect(publicKey.toBase64()).toEqual(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
  })

  it('returns the correct PublicKey is derived from a private key starting with 0x', () => {
    const publicKey = PublicKey.fromPrivateKeyHex('0x' + privateKey)

    expect(publicKey.toBase64()).toEqual(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
  })

  it('returns the correct Ethereum address is derived from a PublicKey', () => {
    const publicKey = PublicKey.fromPrivateKeyHex(privateKey)

    expect(publicKey.toAddress().toHex()).toEqual(
      '0xbdaedec95d563fb05240d6e01821008454c24c36',
    )
  })

  it('return the correct Injective address is derived from a PublicKey', () => {
    const publicKey = PublicKey.fromPrivateKeyHex(privateKey)

    expect(publicKey.toAddress().toBech32()).toEqual(
      'inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r',
    )
  })

  it('returns the correct PublicKey is derived from a public key', () => {
    const publicKey = PublicKey.fromBase64(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )

    expect(publicKey.toBase64()).toEqual(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
  })
})
