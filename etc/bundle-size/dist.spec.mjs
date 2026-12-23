import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import * as exceptions from '@injectivelabs/exceptions'
import * as indexer from '@injectivelabs/sdk-ts/client/indexer'
import { PrivateKey } from '@injectivelabs/sdk-ts/core/accounts'
import * as walletBase from '@injectivelabs/wallet-base'
import * as utils from '@injectivelabs/utils'
import * as utilsLight from '@injectivelabs/utils/light'
import * as walletBaseLight from '@injectivelabs/wallet-base/light'

const exceptionClasses = Object.entries(exceptions).filter(
  ([, value]) =>
    typeof value === 'function' && typeof value.errorClass === 'string',
)

describe('exceptions (dist)', () => {
  it('exports the exception classes', () => {
    expect(exceptionClasses.length).toBeGreaterThanOrEqual(20)
  })

  it.each(exceptionClasses)(
    '%s keeps its errorClass static and instanceof chain',
    (name, Exception) => {
      const error = new Exception(new Error('boom'))

      expect(Exception.errorClass).toBe(name)
      expect(error).toBeInstanceOf(Exception)
      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe(Exception.errorClass)
      expect(error.originalMessage).toBe('boom')
    },
  )
})

const streamTransformers = Object.entries(indexer).filter(([name]) =>
  name.endsWith('StreamTransformer'),
)

describe('stream transformers (dist)', () => {
  it('exports the stream transformers', () => {
    expect(streamTransformers.length).toBeGreaterThanOrEqual(10)
  })

  it.each(streamTransformers)(
    '%s keeps its static callbacks',
    (_name, Transformer) => {
      const callbacks = Object.getOwnPropertyNames(Transformer).filter((key) =>
        key.endsWith('Callback'),
      )

      expect(callbacks.length).toBeGreaterThan(0)

      for (const key of callbacks) {
        expect(typeof Transformer[key]).toBe('function')
      }
    },
  )
})

describe('PrivateKey (dist)', () => {
  it('derives and signs', () => {
    const privateKey = PrivateKey.fromHex(
      'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3',
    )
    const signature = privateKey.sign(new TextEncoder().encode('injective'))

    expect(privateKey.toBech32()).toBe(
      'inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r',
    )
    expect(Buffer.from(signature).toString('hex')).toBe(
      'a44202e2fcf0d08b1a4a140b05d8a1951872ce9deb2c3201cfda87b499ffee60563947bd4dc6dec7f79e76130b0fb1ed49adb0743bd1e54cf511094ae674f079',
    )
    expect(
      PrivateKey.fromMnemonic(
        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      ).toHex(),
    ).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94')
  })

  // The build must not emit `wallet` as a class field: it would be enumerable.
  it('has only the address as an enumerable own property', () => {
    expect(Object.keys(PrivateKey.fromHex('a1'.repeat(32)))).toEqual([
      'address',
    ])
  })
})

describe('chain error mapping (dist)', () => {
  const map = (message, context) => {
    const error = new exceptions.TransactionException(
      new Error(message),
      context,
    )

    return {
      message: error.message,
      contextModule: error.contextModule,
      contextCode: error.contextCode,
    }
  }

  it.each([
    [
      'spot market not found: invalid request',
      {
        contextModule: exceptions.TransactionChainErrorModule.Exchange,
        contextCode:
          exceptions.ChainExchangeModuleErrorCode.ErrSpotMarketNotFound,
      },
      {
        message: 'The spot market has not been found',
        contextModule: 'exchange',
        contextCode: 2,
      },
    ],
    [
      'insufficient fee; got: 10inj required: 20inj',
      {},
      {
        message: 'You do not have enough funds to cover the transaction fees.',
        contextModule: 'sdk',
        contextCode: 13,
      },
    ],
    [
      'market launch proposal is pending',
      {},
      {
        message: 'A market launch proposal is pending',
        contextModule: 'insurance',
        contextCode: 20,
      },
    ],
  ])('maps %j', (message, context, expected) => {
    expect(map(message, context)).toEqual(expected)
  })
})

describe('wallet-base entries (dist)', () => {
  it.each(Object.entries(walletBaseLight))(
    '%s is the same object from /light and the root',
    (name, value) => {
      expect(walletBase[name]).toBe(value)
    },
  )
})

describe('utils entries (dist)', () => {
  it.each([
    'Status',
    'StatusType',
    'capitalize',
    'toPascalCase',
    'snakeToPascal',
    'formatWalletAddress',
  ])('%s is the same object from /light and the root', (name) => {
    expect(utilsLight[name]).toBeDefined()
    expect(utils[name]).toBe(utilsLight[name])
  })
})

describe('consumer bundle (dist)', () => {
  it('bundles getInjectiveAddress from the sdk-ts root to under 5 KiB gzipped', async () => {
    const result = await build({
      stdin: {
        contents: "export { getInjectiveAddress } from '@injectivelabs/sdk-ts'",
        resolveDir: import.meta.dirname,
        loader: 'js',
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      logLevel: 'silent',
    })
    const gzipped = gzipSync(result.outputFiles[0].contents).length

    expect(gzipped, `${(gzipped / 1024).toFixed(1)} KiB gzipped`).toBeLessThan(
      5 * 1024,
    )
  })
})
