import { inspect } from 'node:util'
import { gzipSync } from 'node:zlib'
import { build, version as esbuildVersion } from 'esbuild'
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

  it('runs a static callback', () => {
    expect(
      indexer.IndexerSpotStreamTransformer.tradesStreamCallback({
        operationType: 'insert',
        timestamp: '1700000000000',
      }),
    ).toEqual({
      trade: undefined,
      operation: 'insert',
      timestamp: '1700000000000',
    })
  })
})

describe('PrivateKey (dist)', () => {
  const toHex = (bytes) => Buffer.from(bytes).toString('hex')
  const mnemonic =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

  it('derives keys and addresses', () => {
    const fromHex = PrivateKey.fromHex(
      'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3',
    )
    const fromMnemonic = PrivateKey.fromMnemonic(mnemonic)

    expect(fromHex.toHex()).toBe('0xbdAEdEc95d563Fb05240d6e01821008454c24C36')
    expect(fromHex.toBech32()).toBe(
      'inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r',
    )
    expect(fromHex.toPublicKey().toBase64()).toBe(
      'A13cTVZCuTg+Lwh7LuiLcgf2KG68nzEOnfFAbszCwxgT',
    )
    expect(fromMnemonic.toPrivateKeyHex()).toBe(
      '0x1ab42cc412b618bdea3a599e3c9bae199ebf030895b039e9db1e30dafb12b727',
    )
    expect(fromMnemonic.toHex()).toBe(
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    )
    expect(PrivateKey.fromMnemonic(mnemonic, "m/44'/118'/0'/0/0").toHex()).toBe(
      '0x7C1B02B575545d4F24243C229bC9a5ef1649b346',
    )
  })

  it('signs', () => {
    const privateKey = PrivateKey.fromHex(
      'f9db9bf330e23cb7839039e944adef6e9df447b90b503d5b4464c90bea9022f3',
    )

    expect(toHex(privateKey.sign(new TextEncoder().encode('injective')))).toBe(
      'a44202e2fcf0d08b1a4a140b05d8a1951872ce9deb2c3201cfda87b499ffee60563947bd4dc6dec7f79e76130b0fb1ed49adb0743bd1e54cf511094ae674f079',
    )
  })

  it('rejects invalid input like ethers did', () => {
    expect(() => PrivateKey.fromMnemonic(` ${mnemonic}`)).toThrow(
      expect.objectContaining({
        name: 'TypeError',
        code: 'INVALID_ARGUMENT',
        argument: 'mnemonic',
      }),
    )
    expect(() => PrivateKey.fromHex('0'.repeat(64))).toThrow(Error)
  })

  it('never exposes the key bytes when serialized or inspected', () => {
    const hex = 'a1'.repeat(32)
    const privateKey = PrivateKey.fromHex(hex)
    const bytes = [...Buffer.from(hex, 'hex')].join(',')

    for (const shown of [
      JSON.stringify(privateKey),
      JSON.stringify({ privateKey }),
      inspect(privateKey, { depth: null, showHidden: true }),
    ]) {
      expect(shown).not.toContain(hex)
      expect(shown).not.toContain(bytes)
      expect(shown).not.toContain('161, 161, 161')
    }
    expect(Object.keys(privateKey)).toEqual([])
  })
})

describe('chain error mapping (dist)', () => {
  const M = exceptions.TransactionChainErrorModule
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
        contextModule: M.Exchange,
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
      'insurance fund already exists',
      {
        contextModule: M.Insurance,
        contextCode:
          exceptions.ChainInsuranceErrorCodes.ErrInsuranceFundAlreadyExists,
      },
      {
        message: 'The insurance fund already exists',
        contextModule: 'insurance',
        contextCode: 1,
      },
    ],
    [
      'x',
      {
        contextModule: M.Staking,
        contextCode: exceptions.ChainStakingErrorCodes.ErrEmptyValidatorAddr,
      },
      {
        message: 'empty validator address',
        contextModule: 'staking',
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
      'failed to execute message; message index: 0: spot market not found: invalid request',
      {},
      {
        message: 'The spot market has not been found',
        contextModule: 'exchange',
        contextCode: 2,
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
    [
      'something nobody maps',
      {},
      {
        message: 'something nobody maps',
        contextModule: undefined,
        contextCode: -1,
      },
    ],
  ])('maps %j', (message, context, expected) => {
    expect(map(message, context)).toEqual(expected)
  })
})

describe('wallet-base entries (dist)', () => {
  it.each([
    'Wallet',
    'WalletAction',
    'BroadcastMode',
    'MagicProvider',
    'TurnkeyProvider',
    'WalletDeviceType',
    'StrategyEventType',
    'WalletEventListener',
    'EvmWalletProviderErrorCode',
    'WalletConnectStrategyEventType',
    'WalletStrategyEmitterEventType',
    'isEvmWallet',
    'isCosmosWallet',
    'isEip712V3Wallet',
    'isEvmBrowserWallet',
    'isEip712V2OnlyWallet',
    'isCosmosBrowserWallet',
    'isCosmosAminoOnlyWallet',
  ])('%s is the same object from /light and the root', (name) => {
    expect(walletBaseLight[name]).toBeDefined()
    expect(walletBase[name]).toBe(walletBaseLight[name])
  })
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

  it('keeps light getDefaultStdFee key order', () => {
    expect(JSON.stringify(utilsLight.getDefaultStdFee())).toBe(
      '{"amount":[{"denom":"inj","amount":"64000000000000"}],"gas":"400000","payer":"","granter":"","feePayer":""}',
    )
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

    expect(esbuildVersion).toBe('0.28.1')
    expect(gzipped, `${(gzipped / 1024).toFixed(1)} KiB gzipped`).toBeLessThan(
      5 * 1024,
    )
  })
})
