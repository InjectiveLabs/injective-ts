import { vi, afterEach } from 'vitest'
import { Network } from '@injectivelabs/networks'
import { PublicKey, PrivateKey } from '@injectivelabs/sdk-ts/core/accounts'
import { IndexerGrpcWeb3GwApi } from '@injectivelabs/sdk-ts/client/indexer'
import {
  Wallet,
  WalletStrategyEmitterEventType,
} from '@injectivelabs/wallet-base'
import {
  MsgAuthzExec,
  MsgWithdrawV2,
  MsgCreateSpotLimitOrder,
} from '@injectivelabs/sdk-ts/core/modules'
import {
  ChainGrpcAuthApi,
  ChainGrpcTxFeesApi,
  ChainGrpcTendermintApi,
} from '@injectivelabs/sdk-ts/client/chain'
import {
  getStdFee,
  AbortError,
  toBigNumber,
  isAbortError,
  DEFAULT_EXCHANGE_LIMIT,
} from '@injectivelabs/utils'
import {
  GeneralException,
  ChainCosmosErrorCode,
  TransactionException,
  TransactionChainErrorModule,
} from '@injectivelabs/exceptions'
import {
  TxClient,
  TxGrpcApi,
  SIGN_DIRECT,
  TxInclusionStrategy,
  CosmosTxV1Beta1TxPb,
  MsgBroadcasterWithPk,
  TxObservationAbortError,
} from '@injectivelabs/sdk-ts/core/tx'
import { MsgBroadcaster } from './MsgBroadcaster.js'
import type { TxResponse } from '@injectivelabs/sdk-ts/core/tx'
import type { MsgBroadcasterOptions } from './types.js'
import type BaseWalletStrategy from '../strategy/BaseWalletStrategy.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeTxResponse = (txHash = 'TEST_HASH'): TxResponse =>
  ({
    txHash,
    height: 100,
    code: 0,
    rawLog: '',
    gasWanted: 100000,
    gasUsed: 80000,
    events: [],
    data: '',
    info: '',
    codespace: '',
    timestamp: '',
    txhash: txHash,
    logs: [],
  }) as unknown as TxResponse

const makeValidTxRawBytes = () => {
  const txRaw = CosmosTxV1Beta1TxPb.TxRaw.create({
    bodyBytes: new Uint8Array(),
    authInfoBytes: new Uint8Array(),
    signatures: [],
  })
  return CosmosTxV1Beta1TxPb.TxRaw.toBinary(txRaw)
}

const makeMessage = () =>
  ({
    toBinary: () => new Uint8Array(),
    toDirectSign: () => ({ type: '/cosmos.bank.v1beta1.MsgSend' }),
  }) as any

const makeFixedGasMessage = () =>
  ({
    toBinary: () => new Uint8Array(),
    toDirectSign: () => ({
      type: '/injective.exchange.v2.MsgWithdraw',
      message: {},
    }),
    toWeb3: () => ({ '@type': '/injective.exchange.v2.MsgWithdraw' }),
    toWeb3Gw: () => ({ '@type': '/injective.exchange.v2.MsgWithdraw' }),
  }) as any

const makeDirectSignResponse = (pubKey = 'mockPubKeyBase64') => ({
  signed: {
    bodyBytes: new Uint8Array(),
    authInfoBytes: new Uint8Array(),
  },
  signature: {
    signature: 'bW9ja1NpZw==',
    pub_key: { value: pubKey, type: 'ed25519' },
  },
})

const makeBaseAccount = (overrides: Record<string, unknown> = {}) => ({
  accountNumber: 1,
  sequence: 1,
  pubKey: { key: 'mockPubKeyBase64' },
  ...overrides,
})

const createMockWalletStrategy = () =>
  ({
    wallet: 'keplr',
    getWallet: vi.fn().mockReturnValue('keplr'),
    getWalletDeviceType: vi.fn().mockResolvedValue('browser'),
    getPubKey: vi.fn().mockResolvedValue('mockPubKeyBase64'),
    getEthereumChainId: vi.fn().mockResolvedValue(undefined),
    signCosmosTransaction: vi.fn().mockResolvedValue(makeDirectSignResponse()),
    sendTransaction: vi.fn().mockResolvedValue({ txHash: 'MOCK_TX_HASH' }),
    getCosmosWallet: vi.fn(),
    emit: vi.fn().mockReturnValue(true),
  }) as unknown as BaseWalletStrategy

afterEach(() => {
  vi.restoreAllMocks()
})

describe('MsgBroadcaster cancellation', () => {
  const privateKey = '0x' + '1'.padStart(64, '0')
  const txHash = 'A'.repeat(64)
  const reason = { source: 'observation' }
  const createBroadcaster = () =>
    new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })

  describe.each([
    'broadcast',
    'broadcastV2',
    'broadcastWithFeeDelegation',
    'broadcastWithFeePayerSig',
  ] as const)('%s', (method) => {
    it.each([
      'pre-submission',
      'post-submission',
      'failure',
      'unsignalled-abort',
    ] as const)('preserves %s errors and event semantics', async (phase) => {
      const broadcaster = createBroadcaster()
      const controller = new AbortController()
      if (phase === 'pre-submission') controller.abort(reason)
      const txInclusion = { signal: controller.signal }
      const error =
        phase === 'pre-submission' || phase === 'unsignalled-abort'
          ? new AbortError(reason)
          : phase === 'post-submission'
            ? new TxObservationAbortError(txHash, reason)
            : new TransactionException(new Error('chain failure'))
      let pending: Promise<unknown>
      if (method === 'broadcastWithFeePayerSig') {
        vi.spyOn(TxGrpcApi.prototype, 'broadcast').mockRejectedValue(error)
        pending = broadcaster[method]({
          tx: makeValidTxRawBytes(),
          privateKey,
          feePayerSig: '0x00',
          accountNumber: 1,
          txInclusion,
        })
      } else {
        vi.spyOn(
          broadcaster as any,
          method === 'broadcastWithFeeDelegation'
            ? 'broadcastDirectSignWithFeeDelegation'
            : 'broadcastDirectSign',
        ).mockRejectedValue(error)
        pending = broadcaster[method]({
          msgs: [],
          injectiveAddress: PrivateKey.fromHex(privateKey).toBech32(),
          txInclusion,
        })
      }
      const result = await pending.catch((e: unknown) => e)
      // An abort-shaped error is only a cancellation when our signal
      // aborted or it came from observing the submitted tx.
      const isFailure = phase === 'failure' || phase === 'unsignalled-abort'
      expect(isAbortError(result)).toBe(!isFailure)
      if (phase === 'unsignalled-abort') {
        expect(result).toBeInstanceOf(TransactionException)
      } else {
        expect(result).toBe(error)
      }
      if (isFailure) {
        expect(broadcaster.walletStrategy.emit).toHaveBeenCalledWith(
          WalletStrategyEmitterEventType.TransactionFail,
        )
        expect(broadcaster.walletStrategy.emit).not.toHaveBeenCalledWith(
          'transaction-cancelled',
          expect.anything(),
        )
      } else {
        expect(broadcaster.walletStrategy.emit).not.toHaveBeenCalledWith(
          WalletStrategyEmitterEventType.TransactionFail,
        )
        const cancellations = vi
          .mocked(broadcaster.walletStrategy.emit)
          .mock.calls.filter(
            ([event]) =>
              event === WalletStrategyEmitterEventType.TransactionCancelled,
          )
        expect(cancellations).toEqual([['transaction-cancelled', error]])
        expect(broadcaster.walletStrategy.emit).not.toHaveBeenCalledWith(
          WalletStrategyEmitterEventType.TransactionBroadcastEnd,
        )
      }
    })
  })

  it.each(['direct', 'prepared', 'unprepared'] as const)(
    'retains the submitted hash during %s inclusion cancellation',
    async (path) => {
      const broadcaster = createBroadcaster()
      const cancellation = new AbortError(reason)
      vi.spyOn(TxGrpcApi.prototype, 'waitForTxInclusion').mockRejectedValue(
        cancellation,
      )
      const waiter = {
        wait: vi.fn().mockRejectedValue(cancellation),
        close: vi.fn(),
      }
      const pending =
        path === 'direct'
          ? (broadcaster as any).waitForTxInclusion({ txHash, timeout: 100 })
          : (broadcaster as any).waitForPreparedTxInclusion({
              tx: {},
              responseTxHash: txHash,
              timeout: 100,
              inclusionWaiter: path === 'prepared' ? waiter : undefined,
            })
      const error = await pending.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TxObservationAbortError)
      expect(error).toMatchObject({ txHash, reason, code: 'ERR_CANCELED' })
    },
  )
})

describe('MsgBroadcaster options', () => {
  it('updates boolean options with explicit false values', () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      simulateTx: true,
      useDynamicBaseFee: true,
      useFixedGas: true,
      walletStrategy: createMockWalletStrategy(),
      txTimeoutOnFeeDelegation: true,
    })

    broadcaster.setOptions({
      simulateTx: false,
      useDynamicBaseFee: false,
      useFixedGas: false,
      txTimeoutOnFeeDelegation: false,
    })

    expect(broadcaster.simulateTx).toBe(false)
    expect(broadcaster.useDynamicBaseFee).toBe(false)
    expect(broadcaster.useFixedGas).toBe(false)
    expect(broadcaster.txTimeoutOnFeeDelegation).toBe(false)
  })

  it('skips dynamic base fee by default', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })
    const fetchEipBaseFee = vi
      .spyOn(ChainGrpcTxFeesApi.prototype, 'fetchEipBaseFee')
      .mockResolvedValue({ baseFee: '999' } as any)

    await (broadcaster as any).getStdFeeWithDynamicBaseFee({ gas: '400000' })

    expect(fetchEipBaseFee).not.toHaveBeenCalled()
  })

  it('fetches dynamic base fee when explicitly enabled', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      useDynamicBaseFee: true,
      walletStrategy: createMockWalletStrategy(),
    })
    const fetchEipBaseFee = vi
      .spyOn(ChainGrpcTxFeesApi.prototype, 'fetchEipBaseFee')
      .mockResolvedValue({ baseFee: '170000000' } as any)

    await (broadcaster as any).getStdFeeWithDynamicBaseFee({ gas: '400000' })

    expect(fetchEipBaseFee).toHaveBeenCalledOnce()
  })

  it('does not simulate or fetch dynamic base fee when both are disabled', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      simulateTx: false,
      useDynamicBaseFee: false,
      walletStrategy: createMockWalletStrategy(),
    })
    const fetchEipBaseFee = vi
      .spyOn(ChainGrpcTxFeesApi.prototype, 'fetchEipBaseFee')
      .mockResolvedValue({ baseFee: '170000000' } as any)
    const simulateTxWithSigners = vi.spyOn(
      broadcaster as any,
      'simulateTxWithSigners',
    )

    await (broadcaster as any).getTxWithSignersAndStdFee({
      chainId: 'injective-888',
      memo: '',
      message: [makeMessage()],
      timeoutHeight: 100,
      signers: {
        sequence: 1,
        accountNumber: 1,
        pubKey: 'mockPubKeyBase64',
      },
      fee: {
        amount: [{ denom: 'inj', amount: '64000000000000' }],
        gas: '400000',
      },
    })

    expect(fetchEipBaseFee).not.toHaveBeenCalled()
    expect(simulateTxWithSigners).not.toHaveBeenCalled()
  })

  it('encodes the dynamically adjusted fee returned to callers', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      simulateTx: true,
      useDynamicBaseFee: true,
      useFixedGas: true,
      walletStrategy: createMockWalletStrategy(),
    })
    const dynamicFee = {
      amount: [{ denom: 'inj', amount: '123' }],
      gas: '777',
    }
    vi.spyOn(
      broadcaster as any,
      'getStdFeeWithDynamicBaseFee',
    ).mockResolvedValue(dynamicFee)

    const result = await (broadcaster as any).getTxWithSignersAndStdFee(
      {
        chainId: 'injective-888',
        memo: '',
        message: [makeMessage()],
        timeoutHeight: 100,
        signers: {
          sequence: 1,
          accountNumber: 1,
          pubKey: 'mockPubKeyBase64',
        },
        fee: {
          amount: [{ denom: 'inj', amount: '1' }],
          gas: '400000',
        },
      },
      false,
    )
    const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
      result.txRaw.authInfoBytes,
    )

    expect(result.stdFee).toBe(dynamicFee)
    expect(authInfo.fee?.gasLimit).toBe(777n)
    expect(authInfo.fee?.amount[0].amount).toBe('123')
  })

  it('preserves legacy fee encoding when fixed gas is disabled', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      simulateTx: false,
      useDynamicBaseFee: true,
      walletStrategy: createMockWalletStrategy(),
    })
    const dynamicFee = {
      amount: [{ denom: 'inj', amount: '123' }],
      gas: '777',
    }
    vi.spyOn(
      broadcaster as any,
      'getStdFeeWithDynamicBaseFee',
    ).mockResolvedValue(dynamicFee)

    const result = await (broadcaster as any).getTxWithSignersAndStdFee({
      chainId: 'injective-888',
      memo: '',
      message: [makeMessage()],
      timeoutHeight: 100,
      signers: {
        sequence: 1,
        accountNumber: 1,
        pubKey: 'mockPubKeyBase64',
      },
      fee: {
        amount: [{ denom: 'inj', amount: '1' }],
        gas: '400000',
      },
    })
    const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
      result.txRaw.authInfoBytes,
    )

    expect(result.stdFee).toBe(dynamicFee)
    expect(authInfo.fee?.gasLimit).toBe(400000n)
    expect(authInfo.fee?.amount[0].amount).toBe('1')
  })
})

describe('MsgBroadcaster account and height details', () => {
  it('uses provided account details and latest height without RPC calls', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })
    const fetchAccount = vi.spyOn(ChainGrpcAuthApi.prototype, 'fetchAccount')
    const fetchLatestBlock = vi.spyOn(
      ChainGrpcTendermintApi.prototype,
      'fetchLatestBlock',
    )
    const baseAccount = makeBaseAccount()

    const result = await (broadcaster as any).fetchAccountAndBlockDetails({
      latestHeight: '123',
      address: 'inj1test',
      existingAccountDetails: baseAccount,
    })

    expect(result).toEqual({ latestHeight: '123', baseAccount })
    expect(fetchAccount).not.toHaveBeenCalled()
    expect(fetchLatestBlock).not.toHaveBeenCalled()
  })

  it('fetches account only when timeout height is provided', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })
    const baseAccount = makeBaseAccount()
    const fetchAccount = vi
      .spyOn(ChainGrpcAuthApi.prototype, 'fetchAccount')
      .mockResolvedValue({ baseAccount } as any)
    const fetchLatestBlock = vi.spyOn(
      ChainGrpcTendermintApi.prototype,
      'fetchLatestBlock',
    )

    const result = await (broadcaster as any).fetchAccountAndBlockDetails({
      timeoutHeight: '456',
      address: 'inj1test',
    })

    expect(result).toEqual({ latestHeight: undefined, baseAccount })
    expect(fetchAccount).toHaveBeenCalledOnce()
    expect(fetchLatestBlock).not.toHaveBeenCalled()
  })

  it('fetches account and latest block in parallel when neither height is provided', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })
    let isAccountFetchStarted = false
    let isLatestBlockFetchStarted = false
    let resolveAccountFetch: (value: unknown) => void = () => undefined
    let resolveLatestBlockFetch: (value: unknown) => void = () => undefined
    const accountFetchPromise = new Promise((resolve) => {
      resolveAccountFetch = resolve
    })
    const latestBlockFetchPromise = new Promise((resolve) => {
      resolveLatestBlockFetch = resolve
    })

    vi.spyOn(ChainGrpcAuthApi.prototype, 'fetchAccount').mockImplementation(
      () => {
        isAccountFetchStarted = true

        return accountFetchPromise as any
      },
    )
    vi.spyOn(
      ChainGrpcTendermintApi.prototype,
      'fetchLatestBlock',
    ).mockImplementation(() => {
      isLatestBlockFetchStarted = true

      return latestBlockFetchPromise as any
    })

    const resultPromise = (broadcaster as any).fetchAccountAndBlockDetails({
      address: 'inj1test',
    })
    await Promise.resolve()

    expect(isAccountFetchStarted).toBe(true)
    expect(isLatestBlockFetchStarted).toBe(true)

    const baseAccount = makeBaseAccount()
    resolveAccountFetch({ baseAccount })
    resolveLatestBlockFetch({ header: { height: '789' } })

    await expect(resultPromise).resolves.toEqual({
      baseAccount,
      latestHeight: '789',
    })
  })
})

describe('MsgBroadcaster fixed exchange gas', () => {
  let broadcaster: MsgBroadcaster

  beforeEach(() => {
    broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      simulateTx: true,
      useFixedGas: true,
      txTimeoutOnFeeDelegation: false,
      walletStrategy: createMockWalletStrategy(),
    })
    vi.spyOn(broadcaster as any, 'getEvmChainId').mockResolvedValue(1)
  })

  it.each([
    [Wallet.Keplr, 662400],
    [Wallet.Leap, 662400],
    [Wallet.Ninji, 662400],
    [Wallet.OWallet, 662400],
    [Wallet.Cosmostation, 662400],
    [Wallet.LedgerCosmos, 662400],
    [Wallet.PrivateKeyCosmos, 662400],
    [Wallet.Metamask, 552000],
    [Wallet.KeplrEvm, 552000],
    [Wallet.PrivateKey, 552000],
  ] as const)('uses %s spot order gas limit %i', (wallet, gasLimit) => {
    broadcaster.walletStrategy.wallet = wallet
    const msg = MsgCreateSpotLimitOrder.fromJSON({
      marketId: '0x' + '1'.repeat(64),
      subaccountId: '0x' + '2'.repeat(64),
      injectiveAddress: 'inj1test',
      feeRecipient: 'inj1test',
      price: '10',
      quantity: '1',
      orderType: 1,
    })

    expect((broadcaster as any).resolveGasOptions(msg)).toEqual({
      gas: gasLimit.toString(),
      gasLimit,
      estimateGas: false,
    })
  })

  it('preserves explicit gas overrides', () => {
    expect(
      (broadcaster as any).resolveGasOptions(makeFixedGasMessage(), 123456),
    ).toEqual({ gas: '123456', gasLimit: 123456, estimateGas: false })
  })

  it.each([true, false])(
    'encodes buffered gas and fees without simulation (simulateTx: %s)',
    async (simulateTx) => {
      broadcaster.setOptions({ simulateTx })
      const msg = makeFixedGasMessage()
      const { gas, estimateGas } = (broadcaster as any).resolveGasOptions(msg)
      const simulate = vi.spyOn(broadcaster as any, 'simulateTxWithSigners')

      const { txRaw } = await (broadcaster as any).getTxWithSignersAndStdFee(
        {
          chainId: 'injective-888',
          message: [msg],
          signers: {
            sequence: 1,
            accountNumber: 1,
            pubKey: 'mockPubKeyBase64',
          },
          fee: getStdFee({ gas, payer: 'inj1payer' }),
        },
        estimateGas,
      )
      const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
        txRaw.authInfoBytes,
      )

      expect(simulate).not.toHaveBeenCalled()
      expect(authInfo.fee).toMatchObject({
        gasLimit: 384000n,
        payer: 'inj1payer',
        amount: [{ denom: 'inj', amount: '61440000000000' }],
      })
    },
  )

  it.each([1, 1.5])(
    'keeps the Cosmos fixed gas buffer at 1.2 with gasBufferCoefficient %s',
    (gasBufferCoefficient) => {
      broadcaster.gasBufferCoefficient = gasBufferCoefficient

      expect(
        (broadcaster as any).resolveGasOptions(makeFixedGasMessage()),
      ).toEqual({ gas: '384000', gasLimit: 384000, estimateGas: false })
    },
  )

  it('scopes the Cosmos buffer to wallet-core across DirectSign entry points', async () => {
    const privateKey = PrivateKey.fromHex(
      '0x0000000000000000000000000000000000000000000000000000000000000001',
    )
    const injectiveAddress = privateKey.toBech32()
    const pubKey = privateKey.toPublicKey().toBase64()
    const msg = MsgWithdrawV2.fromJSON({
      injectiveAddress,
      subaccountId: '0x' + '0'.repeat(64),
      amount: { denom: 'inj', amount: '1' },
    })
    const walletStrategy = broadcaster.walletStrategy
    walletStrategy.wallet = Wallet.PrivateKeyCosmos
    vi.spyOn(walletStrategy, 'getWallet').mockReturnValue(
      Wallet.PrivateKeyCosmos,
    )
    vi.spyOn(walletStrategy, 'getPubKey').mockResolvedValue(pubKey)
    vi.spyOn(
      broadcaster as any,
      'fetchAccountAndBlockDetails',
    ).mockResolvedValue({
      latestHeight: '100',
      baseAccount: makeBaseAccount({ pubKey: { key: pubKey } }),
    })
    const walletSign = vi
      .spyOn(walletStrategy, 'signCosmosTransaction')
      .mockRejectedValue(new Error('stop before wallet signing'))
    const walletSimulate = vi
      .spyOn(broadcaster as any, 'simulateTxWithSigners')
      .mockRejectedValue(new Error('unexpected wallet simulation'))

    await expect(
      broadcaster.broadcast({
        msgs: msg,
        injectiveAddress,
        timeoutHeight: 100,
      }),
    ).rejects.toThrow('stop before wallet signing')

    const sdkBroadcaster = new MsgBroadcasterWithPk({
      network: Network.Devnet,
      privateKey,
      simulateTx: true,
      useFixedGas: true,
    })
    vi.spyOn(sdkBroadcaster as any, 'getTimeoutHeight').mockResolvedValue(
      toBigNumber(100),
    )
    const sdkBroadcast = vi
      .spyOn(sdkBroadcaster as any, 'broadcastTxRaw')
      .mockRejectedValue(new Error('stop before SDK broadcast'))
    const sdkSimulate = vi
      .spyOn(sdkBroadcaster as any, 'simulateTxRaw')
      .mockRejectedValue(new Error('unexpected SDK simulation'))

    await expect(
      sdkBroadcaster.broadcast(
        { msgs: msg },
        { accountNumber: 1, sequence: 1, address: injectiveAddress },
      ),
    ).rejects.toThrow('stop before SDK broadcast')

    const walletTxRaw = walletSign.mock.calls[0][0].txRaw
    const sdkTxRaw = sdkBroadcast.mock.calls[0][0]
    const walletAuthInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
      walletTxRaw.authInfoBytes,
    )
    const sdkAuthInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
      sdkTxRaw.authInfoBytes,
    )

    expect(walletTxRaw.bodyBytes).toEqual(sdkTxRaw.bodyBytes)
    expect(walletAuthInfo.signerInfos).toEqual(sdkAuthInfo.signerInfos)
    expect(walletAuthInfo.signerInfos[0].modeInfo?.sum).toEqual({
      oneofKind: 'single',
      single: { mode: SIGN_DIRECT },
    })
    expect(walletAuthInfo.fee?.gasLimit).toBe(384000n)
    expect(sdkAuthInfo.fee?.gasLimit).toBe(320000n)
    expect(walletSimulate).not.toHaveBeenCalled()
    expect(sdkSimulate).not.toHaveBeenCalled()
  })

  it('preserves fallback gas when fixed gas is unavailable and simulation is disabled', () => {
    broadcaster.setOptions({ simulateTx: false })
    const msg = MsgAuthzExec.fromJSON({
      grantee: 'inj1test',
      msgs: makeFixedGasMessage(),
    })

    expect((broadcaster as any).resolveGasOptions(msg)).toEqual({
      gas: DEFAULT_EXCHANGE_LIMIT.toString(),
      gasLimit: DEFAULT_EXCHANGE_LIMIT,
      estimateGas: false,
    })
  })

  it.each(
    ['broadcastEip712', 'broadcastEip712V2', 'broadcastDirectSign'].flatMap(
      (method) => [false, true].map((authz) => ({ method, authz })),
    ),
  )(
    'uses simulation in $method only for authz wrappers (authz: $authz)',
    async ({ method, authz }) => {
      const isDirectSign = method === 'broadcastDirectSign'
      broadcaster.walletStrategy.wallet = isDirectSign
        ? Wallet.Keplr
        : Wallet.Metamask
      vi.spyOn(
        broadcaster as any,
        'fetchAccountAndBlockDetails',
      ).mockResolvedValue({
        latestHeight: '100',
        baseAccount: makeBaseAccount(),
      })
      const getTxWithSignersAndStdFee = vi
        .spyOn(broadcaster as any, 'getTxWithSignersAndStdFee')
        .mockRejectedValue(new Error('stop after fee resolution'))

      await expect(
        (broadcaster as any)[method]({
          msgs: authz
            ? MsgAuthzExec.fromJSON({
                grantee: 'inj1test',
                msgs: makeFixedGasMessage(),
              })
            : makeFixedGasMessage(),
          ethereumAddress: '0x0000000000000000000000000000000000000001',
          injectiveAddress: 'inj1test',
        }),
      ).rejects.toThrow('stop after fee resolution')

      expect(getTxWithSignersAndStdFee).toHaveBeenCalledWith(
        expect.objectContaining({
          fee: expect.objectContaining({
            gas: authz
              ? DEFAULT_EXCHANGE_LIMIT.toString()
              : isDirectSign
                ? '384000'
                : '320000',
          }),
        }),
        authz,
      )
    },
  )

  it.each([false, true])(
    'uses gateway estimation only for authz wrappers (authz: %s)',
    async (authz) => {
      broadcaster.walletStrategy.wallet = Wallet.Metamask
      const prepareTxRequest = vi
        .spyOn(IndexerGrpcWeb3GwApi.prototype, 'prepareTxRequest')
        .mockRejectedValue(new Error('stop after gateway preparation'))

      await expect(
        (broadcaster as any).broadcastEip712WithFeeDelegation({
          msgs: authz
            ? MsgAuthzExec.fromJSON({
                grantee: 'inj1test',
                msgs: makeFixedGasMessage(),
              })
            : makeFixedGasMessage(),
          ethereumAddress: '0x0000000000000000000000000000000000000001',
          injectiveAddress: 'inj1test',
        }),
      ).rejects.toThrow('stop after gateway preparation')

      expect(prepareTxRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          gasLimit: authz ? DEFAULT_EXCHANGE_LIMIT : 320000,
          estimateGas: authz,
        }),
      )
    },
  )

  it('keeps simulation enabled by default', async () => {
    broadcaster.setOptions({ useFixedGas: false })
    vi.spyOn(
      broadcaster as any,
      'fetchAccountAndBlockDetails',
    ).mockResolvedValue({
      latestHeight: '100',
      baseAccount: makeBaseAccount(),
    })
    const getTxWithSignersAndStdFee = vi
      .spyOn(broadcaster as any, 'getTxWithSignersAndStdFee')
      .mockRejectedValue(new Error('stop after fee resolution'))

    await expect(
      (broadcaster as any).broadcastEip712({
        msgs: makeFixedGasMessage(),
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      }),
    ).rejects.toThrow('stop after fee resolution')

    expect(getTxWithSignersAndStdFee).toHaveBeenCalledWith(
      expect.anything(),
      true,
    )
  })

  it('encodes simulated authz gas with the buffer and preserves the fee granter', async () => {
    const msg = MsgAuthzExec.fromJSON({
      grantee: 'inj1test',
      msgs: makeFixedGasMessage(),
    })
    const simulate = vi
      .spyOn(broadcaster as any, 'simulateTxWithSigners')
      .mockResolvedValue({ gasInfo: { gasUsed: '327054' } })
    const { gas, estimateGas } = (broadcaster as any).resolveGasOptions(msg)

    const result = await (broadcaster as any).getTxWithSignersAndStdFee(
      {
        chainId: 'injective-888',
        memo: '',
        message: [msg],
        timeoutHeight: 100,
        signers: { sequence: 1, accountNumber: 1, pubKey: 'mockPubKeyBase64' },
        fee: {
          amount: [{ denom: 'inj', amount: '1' }],
          gas,
          granter: 'inj1granter',
        },
      },
      estimateGas,
    )
    const authInfo = CosmosTxV1Beta1TxPb.AuthInfo.fromBinary(
      result.txRaw.authInfoBytes,
    )

    expect(simulate).toHaveBeenCalledOnce()
    expect(result.stdFee.gas).toBe('392465')
    expect(authInfo.fee?.gasLimit).toBe(392465n)
    expect(authInfo.fee?.granter).toBe('inj1granter')
  })
})

describe('MsgBroadcaster eip712Version', () => {
  it.each([
    { name: 'Phantom default', wallet: Wallet.Phantom, expected: 'v3' },
    { name: 'Metamask default', wallet: Wallet.Metamask, expected: 'v2' },
    {
      name: 'Phantom forced to v2',
      wallet: Wallet.Phantom,
      options: { eip712Version: 'v2' },
      expected: 'v2',
    },
    {
      name: 'Metamask forced to v3',
      wallet: Wallet.Metamask,
      options: { eip712Version: 'v3' },
      expected: 'v3',
    },
    {
      name: 'Phantom v2 then setOptions v3',
      wallet: Wallet.Phantom,
      options: { eip712Version: 'v2' },
      setOptions: { eip712Version: 'v3' },
      expected: 'v3',
    },
  ] as {
    name: string
    wallet: Wallet
    expected: 'v2' | 'v3'
    options?: Partial<MsgBroadcasterOptions>
    setOptions?: Partial<MsgBroadcasterOptions>
  }[])(
    'passes $expected to the gateway ($name)',
    async ({ wallet, options, setOptions, expected }) => {
      const broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        walletStrategy: createMockWalletStrategy(),
        ...options,
      })
      if (setOptions) broadcaster.setOptions(setOptions)
      broadcaster.walletStrategy.wallet = wallet
      const prepareTxRequest = vi
        .spyOn(IndexerGrpcWeb3GwApi.prototype, 'prepareTxRequest')
        .mockRejectedValue(new Error('stop after gateway preparation'))

      await expect(
        (broadcaster as any).broadcastEip712WithFeeDelegation({
          msgs: makeFixedGasMessage(),
          ethereumAddress: '0x0000000000000000000000000000000000000001',
          injectiveAddress: 'inj1test',
        }),
      ).rejects.toThrow('stop after gateway preparation')

      expect(prepareTxRequest.mock.calls[0][0].eip712Version).toBe(expected)
    },
  )
})

describe('MsgBroadcaster Ledger fixed exchange gas', () => {
  it.each([false, true])(
    'runs Ledger validity simulation only for authz wrappers (authz: %s)',
    async (authz) => {
      const strategy = createMockWalletStrategy()
      const signEIP712CosmosTx = vi.fn().mockResolvedValue({
        signed: {
          memo: '',
          fee: { amount: [{ amount: '1', denom: 'inj' }], gas: '320000' },
          sequence: '1',
          account_number: '1',
          timeout_height: '100',
        },
        signature: { signature: 'bW9ja1NpZw==' },
      })
      Object.assign(strategy, {
        wallet: Wallet.Ledger,
        getWallet: vi.fn().mockReturnValue(Wallet.Ledger),
        getCosmosWallet: vi.fn().mockReturnValue({ signEIP712CosmosTx }),
      })
      const broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        simulateTx: true,
        useFixedGas: true,
        walletStrategy: strategy,
      })
      vi.spyOn(
        broadcaster as any,
        'fetchAccountAndBlockDetails',
      ).mockResolvedValue({
        latestHeight: '100',
        baseAccount: makeBaseAccount(),
      })
      const simulateTxRaw = vi
        .spyOn(broadcaster as any, 'simulateTxRaw')
        .mockResolvedValue({ gasInfo: { gasUsed: '100' } })
      vi.spyOn(TxGrpcApi.prototype, 'broadcast').mockResolvedValue(
        makeTxResponse(),
      )

      broadcaster.endpoints = {
        ...broadcaster.endpoints,
        broadcastGrpc: 'https://broadcast.example.test',
      }
      const message = MsgWithdrawV2.fromJSON({
        subaccountId: '0x' + '1'.repeat(64),
        injectiveAddress: 'inj1test',
        amount: { amount: '1', denom: 'inj' },
      })

      await (broadcaster as any).experimentalBroadcastWalletThroughLedger({
        msgs: authz
          ? MsgAuthzExec.fromJSON({ grantee: 'inj1test', msgs: message })
          : message,
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      })

      expect(TxGrpcApi.prototype.broadcast).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          broadcastEndpoint: 'https://broadcast.example.test',
        }),
      )
      expect(signEIP712CosmosTx).toHaveBeenCalledOnce()
      expect(simulateTxRaw).toHaveBeenCalledTimes(authz ? 1 : 0)
    },
  )
})

// ---------------------------------------------------------------------------
// Event emission order tests
//
// Tests the broadcastWithFeePayerSig path which contains the full event
// lifecycle: PreparationStart → PreparationEnd → BroadcastStart →
// BroadcastSynced (via onBroadcast) → BroadcastEnd.
// ---------------------------------------------------------------------------

describe('MsgBroadcaster event emission order', () => {
  let broadcaster: MsgBroadcaster
  let mockStrategy: BaseWalletStrategy
  let validTxBytes: Uint8Array

  beforeEach(() => {
    mockStrategy = createMockWalletStrategy()
    validTxBytes = makeValidTxRawBytes()

    const options: MsgBroadcasterOptions = {
      network: Network.Devnet,
      walletStrategy: mockStrategy,
    }

    broadcaster = new MsgBroadcaster(options)

    // PrivateKey.fromHex is called early — mock before it's invoked
    vi.spyOn(PrivateKey, 'fromHex').mockReturnValue({
      toHex: () => '0x' + 'ab'.repeat(20),
      sign: vi.fn().mockResolvedValue(new Uint8Array(64)),
      toBech32: vi.fn().mockReturnValue('inj1test'),
      toAddress: vi.fn().mockReturnValue({ address: 'inj1test' }),
    } as any)
  })

  describe('broadcastWithFeePayerSig', () => {
    it('forwards the separate submission endpoint for server-prepared RFQ transactions', async () => {
      broadcaster.endpoints = {
        ...broadcaster.endpoints,
        broadcastGrpc: 'https://broadcast.example.test',
      }
      const broadcast = vi
        .spyOn(TxGrpcApi.prototype, 'broadcast')
        .mockResolvedValue(makeTxResponse())
      await broadcaster.broadcastWithFeePayerSig({
        tx: validTxBytes,
        privateKey: '0x' + 'ab'.repeat(32),
        feePayerSig: 'bW9ja1NpZw==',
        accountNumber: 1,
      })
      expect(broadcast).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          broadcastEndpoint: 'https://broadcast.example.test',
        }),
      )
    })

    it('ends the event lifecycle with cancellation after successful submission', async () => {
      const controller = new AbortController()
      const txHash = 'A'.repeat(64)
      vi.spyOn(TxGrpcApi.prototype as any, 'executeGrpcCall').mockResolvedValue(
        {
          txResponse: { code: 0, txhash: txHash },
        },
      )
      vi.mocked(mockStrategy.emit).mockImplementation((event) => {
        if (event === WalletStrategyEmitterEventType.TransactionBroadcastSynced)
          controller.abort('stop observing')
        return true
      })
      const error = await broadcaster
        .broadcastWithFeePayerSig({
          tx: validTxBytes,
          privateKey: '0x' + 'ab'.repeat(32),
          feePayerSig: 'bW9ja1NpZw==',
          accountNumber: 1,
          txInclusion: { signal: controller.signal },
        })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TxObservationAbortError)
      expect(error).toMatchObject({ txHash, reason: 'stop observing' })
      expect(
        vi.mocked(mockStrategy.emit).mock.calls.map(([event]) => event),
      ).toEqual([
        WalletStrategyEmitterEventType.TransactionPreparationStart,
        WalletStrategyEmitterEventType.TransactionPreparationEnd,
        WalletStrategyEmitterEventType.TransactionBroadcastStart,
        WalletStrategyEmitterEventType.TransactionBroadcastSynced,
        'transaction-cancelled',
      ])
      expect(mockStrategy.emit).toHaveBeenLastCalledWith(
        'transaction-cancelled',
        error,
      )
    })

    it('emits events in correct order: Preparation → Broadcast → Synced → End', async () => {
      vi.spyOn(TxGrpcApi.prototype, 'broadcast').mockImplementation(
        async (_txRaw, options) => {
          if (options?.onBroadcast) {
            options.onBroadcast('MOCK_TX_HASH')
          }
          return makeTxResponse('CONFIRMED_TX')
        },
      )

      await broadcaster.broadcastWithFeePayerSig({
        tx: validTxBytes,
        privateKey: '0x' + 'ab'.repeat(32),
        feePayerSig: 'bW9ja1NpZw==',
        accountNumber: 1,
      })

      const emitCalls = (
        mockStrategy.emit as ReturnType<typeof vi.fn>
      ).mock.calls.map((call: any[]) => call[0])

      expect(emitCalls).toEqual([
        WalletStrategyEmitterEventType.TransactionPreparationStart,
        WalletStrategyEmitterEventType.TransactionPreparationEnd,
        WalletStrategyEmitterEventType.TransactionBroadcastStart,
        WalletStrategyEmitterEventType.TransactionBroadcastSynced,
        WalletStrategyEmitterEventType.TransactionBroadcastEnd,
      ])
    })

    it('per-call txTimeoutInBlocks overrides the broadcaster default', async () => {
      broadcaster.txTimeout = 120

      const broadcastSpy = vi
        .spyOn(TxGrpcApi.prototype, 'broadcast')
        .mockResolvedValue(makeTxResponse('TIMEOUT_OVERRIDE'))

      await broadcaster.broadcastWithFeePayerSig({
        tx: validTxBytes,
        privateKey: '0x' + 'ab'.repeat(32),
        feePayerSig: 'bW9ja1NpZw==',
        accountNumber: 1,
        txTimeoutInBlocks: 5,
      })

      expect(broadcastSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ txTimeout: 5 }),
      )
    })

    it('passes configured tx inclusion options to the SDK broadcaster', async () => {
      const broadcastSpy = vi
        .spyOn(TxGrpcApi.prototype, 'broadcast')
        .mockResolvedValue(makeTxResponse('EVENT_INCLUSION'))

      broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        walletStrategy: mockStrategy,
        endpoints: {
          indexer: 'http://localhost:8888',
          grpc: 'http://localhost:9901',
          rest: 'http://localhost:10337',
          rpc: 'http://localhost:26657',
        },
        txInclusion: {
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
          pollingInterval: 100,
        },
      })

      await broadcaster.broadcastWithFeePayerSig({
        tx: validTxBytes,
        privateKey: '0x' + 'ab'.repeat(32),
        feePayerSig: 'bW9ja1NpZw==',
        accountNumber: 1,
      })

      expect(broadcastSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
          pollingInterval: 100,
          eventInclusion: expect.objectContaining({
            rpcEndpoint: 'http://localhost:26657',
          }),
        }),
      )
    })

    it('passes per-call tx inclusion options to the SDK broadcaster', async () => {
      const broadcastSpy = vi
        .spyOn(TxGrpcApi.prototype, 'broadcast')
        .mockResolvedValue(makeTxResponse('PER_CALL_INCLUSION'))

      broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        walletStrategy: mockStrategy,
        endpoints: {
          indexer: 'http://localhost:8888',
          grpc: 'http://localhost:9901',
          rest: 'http://localhost:10337',
          rpc: 'http://localhost:26657',
        },
        txInclusion: {
          inclusionStrategy: TxInclusionStrategy.Poll,
        },
      })

      await broadcaster.broadcastWithFeePayerSig({
        tx: validTxBytes,
        privateKey: '0x' + 'ab'.repeat(32),
        feePayerSig: 'bW9ja1NpZw==',
        accountNumber: 1,
        txInclusion: {
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
        },
      })

      expect(broadcastSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
          eventInclusion: expect.objectContaining({
            rpcEndpoint: 'http://localhost:26657',
          }),
        }),
      )
    })

    it('prepares inclusion waiting with the hash computed from final tx bytes', async () => {
      const txRaw = CosmosTxV1Beta1TxPb.TxRaw.create({
        bodyBytes: new Uint8Array([1]),
        authInfoBytes: new Uint8Array([2]),
        signatures: [new Uint8Array([3])],
      })
      const txHash = TxClient.hash(txRaw)
      const prepareSpy = vi
        .spyOn(TxGrpcApi.prototype, 'prepareTxInclusionWait')
        .mockResolvedValue({
          txHash,
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
          close: vi.fn(),
          wait: vi.fn().mockResolvedValue(makeTxResponse(txHash)),
        })

      broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        walletStrategy: mockStrategy,
        endpoints: {
          indexer: 'http://localhost:8888',
          grpc: 'http://localhost:9901',
          rest: 'http://localhost:10337',
          rpc: 'http://localhost:26657',
        },
        txInclusion: {
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
        },
      })

      await (broadcaster as any).prepareTxInclusionWaiter({
        tx: {},
        timeout: 1000,
        txRawOrSignResponse: txRaw,
      })

      expect(prepareSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          txHash,
          timeout: 1000,
          options: expect.objectContaining({
            inclusionStrategy: TxInclusionStrategy.TendermintEvent,
            eventInclusion: expect.objectContaining({
              rpcEndpoint: 'http://localhost:26657',
            }),
          }),
        }),
      )
    })

    it('emits TransactionFail on broadcast error — no BroadcastEnd', async () => {
      vi.spyOn(TxGrpcApi.prototype, 'broadcast').mockRejectedValue(
        new TransactionException(new Error('node rejected tx')),
      )

      await expect(
        broadcaster.broadcastWithFeePayerSig({
          tx: validTxBytes,
          privateKey: '0x' + 'ab'.repeat(32),
          feePayerSig: 'bW9ja1NpZw==',
          accountNumber: 1,
        }),
      ).rejects.toThrow()

      const emitCalls = (
        mockStrategy.emit as ReturnType<typeof vi.fn>
      ).mock.calls.map((call: any[]) => call[0])

      expect(emitCalls).toContain(
        WalletStrategyEmitterEventType.TransactionFail,
      )
      expect(emitCalls).not.toContain(
        WalletStrategyEmitterEventType.TransactionBroadcastEnd,
      )
    })
  })

  describe('sendTransaction broadcast callback', () => {
    it('uses per-call timeout height when building direct sign transactions', async () => {
      const txRaw = CosmosTxV1Beta1TxPb.TxRaw.create({
        bodyBytes: new Uint8Array([1]),
        authInfoBytes: new Uint8Array([2]),
        signatures: [new Uint8Array([3])],
      })
      const baseAccount = makeBaseAccount()
      const fetchAccountAndBlockDetails = vi
        .spyOn(broadcaster as any, 'fetchAccountAndBlockDetails')
        .mockResolvedValue({
          baseAccount,
          latestHeight: undefined,
        })
      const getTxWithSignersAndStdFee = vi
        .spyOn(broadcaster as any, 'getTxWithSignersAndStdFee')
        .mockResolvedValue({
          txRaw,
          stdFee: {},
        })

      vi.spyOn(
        broadcaster as any,
        'prepareTxInclusionWaiter',
      ).mockResolvedValue({
        txHash: 'MOCK_TX_HASH',
        inclusionStrategy: TxInclusionStrategy.Poll,
        close: vi.fn(),
        wait: vi.fn().mockResolvedValue(makeTxResponse('MOCK_TX_HASH')),
      })

      await (broadcaster as any).broadcastDirectSign({
        timeoutHeight: '999',
        msgs: makeMessage(),
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      })

      expect(fetchAccountAndBlockDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          timeoutHeight: '999',
          address: 'inj1test',
        }),
      )
      expect(getTxWithSignersAndStdFee).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutHeight: 999 }),
        true,
      )
    })

    it('emits BroadcastSynced from onBroadcast before waiting for confirmation', async () => {
      const events: string[] = []
      const txRaw = CosmosTxV1Beta1TxPb.TxRaw.create({
        bodyBytes: new Uint8Array([1]),
        authInfoBytes: new Uint8Array([2]),
        signatures: [new Uint8Array([3])],
      })
      const wait = vi.fn().mockImplementation(async () => {
        events.push('wait:start')

        return makeTxResponse('MOCK_TX_HASH')
      })

      broadcaster = new MsgBroadcaster({
        network: Network.Devnet,
        walletStrategy: mockStrategy,
        endpoints: {
          indexer: 'http://localhost:8888',
          grpc: 'http://localhost:9901',
          rest: 'http://localhost:10337',
          rpc: 'http://localhost:26657',
        },
        txInclusion: {
          inclusionStrategy: TxInclusionStrategy.TendermintEvent,
          pollingInterval: 100,
        },
      })

      vi.spyOn(
        broadcaster as any,
        'fetchAccountAndBlockDetails',
      ).mockResolvedValue({
        latestHeight: '100',
        baseAccount: {
          accountNumber: 1,
          sequence: 1,
          pubKey: { key: 'mockPubKeyBase64' },
        },
      })
      vi.spyOn(
        broadcaster as any,
        'getTxWithSignersAndStdFee',
      ).mockResolvedValue({
        txRaw,
        stdFee: {},
      })
      vi.spyOn(
        broadcaster as any,
        'prepareTxInclusionWaiter',
      ).mockResolvedValue({
        txHash: 'MOCK_TX_HASH',
        inclusionStrategy: TxInclusionStrategy.TendermintEvent,
        close: vi.fn(),
        wait,
      })
      ;(mockStrategy.emit as ReturnType<typeof vi.fn>).mockImplementation(
        (event: string) => {
          events.push(event)

          return true
        },
      )
      ;(
        mockStrategy.sendTransaction as ReturnType<typeof vi.fn>
      ).mockImplementation(async (_transaction: unknown, options: any) => {
        events.push('sendTransaction:start')
        options.onBroadcast('MOCK_TX_HASH')
        events.push('sendTransaction:end')

        return makeTxResponse('MOCK_TX_HASH')
      })

      await (broadcaster as any).broadcastDirectSign({
        msgs: makeMessage(),
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      })

      const syncedEvents = events.filter(
        (event) =>
          event === WalletStrategyEmitterEventType.TransactionBroadcastSynced,
      )
      const syncedIndex = events.indexOf(
        WalletStrategyEmitterEventType.TransactionBroadcastSynced,
      )

      expect(syncedEvents).toHaveLength(1)
      expect(syncedIndex).toBeGreaterThan(
        events.indexOf('sendTransaction:start'),
      )
      expect(syncedIndex).toBeLessThan(events.indexOf('wait:start'))
      expect(mockStrategy.sendTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          onBroadcast: expect.any(Function),
          txInclusion: expect.objectContaining({
            inclusionStrategy: TxInclusionStrategy.TendermintEvent,
            pollingInterval: 100,
            eventInclusion: expect.objectContaining({
              rpcEndpoint: 'http://localhost:26657',
            }),
          }),
        }),
      )
    })
  })
})

describe('MsgBroadcaster direct sign fee delegation', () => {
  let broadcaster: MsgBroadcaster
  let mockStrategy: BaseWalletStrategy
  let disableGasCheck: ReturnType<typeof vi.fn>
  let enableGasCheck: ReturnType<typeof vi.fn>

  beforeEach(() => {
    disableGasCheck = vi.fn()
    enableGasCheck = vi.fn()
    mockStrategy = createMockWalletStrategy()
    ;(mockStrategy.getCosmosWallet as ReturnType<typeof vi.fn>).mockReturnValue(
      {
        disableGasCheck,
        enableGasCheck,
      },
    )

    broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: mockStrategy,
      endpoints: {
        indexer: 'http://localhost:8888',
        grpc: 'http://localhost:9901',
        rest: 'http://localhost:10337',
        rpc: 'http://localhost:26657',
      },
    })

    vi.spyOn(PublicKey, 'fromBase64').mockReturnValue({
      toAddress: () => ({ address: 'inj1feepayer' }),
      toBase64: () => 'mockFeePayerPubKeyBase64',
    } as any)
    vi.spyOn(ChainGrpcAuthApi.prototype, 'fetchAccount').mockResolvedValue({
      baseAccount: {
        accountNumber: 2,
        sequence: 3,
      },
    } as any)
    vi.spyOn(
      IndexerGrpcWeb3GwApi.prototype,
      'broadcastCosmosTxRequest',
    ).mockResolvedValue({ txHash: 'MOCK_TX_HASH' } as any)
    vi.spyOn(broadcaster as any, 'fetchFeePayerPubKey').mockResolvedValue(
      'mockFeePayerPubKeyBase64',
    )
    vi.spyOn(
      broadcaster as any,
      'fetchAccountAndBlockDetails',
    ).mockResolvedValue({
      latestHeight: '100',
      baseAccount: {
        accountNumber: 1,
        sequence: 1,
        pubKey: { key: 'mockPubKeyBase64' },
      },
    })
    vi.spyOn(broadcaster as any, 'getTxWithSignersAndStdFee').mockResolvedValue(
      {
        txRaw: CosmosTxV1Beta1TxPb.TxRaw.create({
          bodyBytes: new Uint8Array(),
          authInfoBytes: new Uint8Array(),
          signatures: [],
        }),
        stdFee: {},
      },
    )
    vi.spyOn(broadcaster as any, 'prepareTxInclusionWaiter').mockResolvedValue({
      txHash: 'MOCK_TX_HASH',
      inclusionStrategy: TxInclusionStrategy.Poll,
      close: vi.fn(),
      wait: vi.fn(),
    })
    vi.spyOn(
      broadcaster as any,
      'waitForPreparedTxInclusion',
    ).mockResolvedValue(makeTxResponse('MOCK_TX_HASH'))
  })

  it('direct signs PrivateKeyCosmos fee delegation through its Cosmos wallet adapter', async () => {
    Object.assign(mockStrategy, {
      wallet: Wallet.PrivateKeyCosmos,
      getWallet: vi.fn().mockReturnValue(Wallet.PrivateKeyCosmos),
    })

    await (broadcaster as any).broadcastDirectSignWithFeeDelegation({
      gas: { gas: 100000 },
      msgs: makeMessage(),
      ethereumAddress: '0x0000000000000000000000000000000000000001',
      injectiveAddress: 'inj1test',
    })

    expect(mockStrategy.getCosmosWallet).toHaveBeenCalledWith('injective-777')
    expect(mockStrategy.signCosmosTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        address: 'inj1test',
        accountNumber: 1,
      }),
    )
  })

  it.each([false, true])(
    'preserves Keplr gas-check toggling and simulates authz (authz: %s)',
    async (authz) => {
      broadcaster.setOptions({ useFixedGas: true })

      await (broadcaster as any).broadcastDirectSignWithFeeDelegation({
        msgs: authz
          ? MsgAuthzExec.fromJSON({
              grantee: 'inj1test',
              msgs: makeFixedGasMessage(),
            })
          : makeFixedGasMessage(),
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      })

      expect(mockStrategy.getCosmosWallet).toHaveBeenCalledWith('injective-777')
      expect(
        (broadcaster as any).getTxWithSignersAndStdFee,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          fee: expect.objectContaining({
            gas: authz ? DEFAULT_EXCHANGE_LIMIT.toString() : '384000',
          }),
        }),
        authz,
      )
      expect(disableGasCheck).toHaveBeenCalledWith('injective-777')
      expect(enableGasCheck).toHaveBeenCalledWith('injective-777')
    },
  )

  it.each([false, true])(
    'uses gateway estimation for authz when creating a missing account (authz: %s)',
    async (authz) => {
      broadcaster.setOptions({ useFixedGas: true })
      const fetchAccountAndBlockDetails = vi.mocked(
        (broadcaster as any).fetchAccountAndBlockDetails,
      )
      fetchAccountAndBlockDetails
        .mockRejectedValueOnce(
          new GeneralException(new Error('account inj1test not found')),
        )
        .mockResolvedValueOnce({
          latestHeight: '100',
          baseAccount: makeBaseAccount(),
        })
      const prepareCosmosTxRequest = vi
        .spyOn(IndexerGrpcWeb3GwApi.prototype, 'prepareCosmosTxRequest')
        .mockResolvedValue({} as any)

      await (broadcaster as any).broadcastDirectSignWithFeeDelegation({
        msgs: authz
          ? MsgAuthzExec.fromJSON({
              grantee: 'inj1test',
              msgs: makeFixedGasMessage(),
            })
          : makeFixedGasMessage(),
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      })

      expect(prepareCosmosTxRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          gasLimit: authz ? DEFAULT_EXCHANGE_LIMIT : 384000,
          estimateGas: authz,
        }),
      )
    },
  )

  it('keeps missing-account gateway preparation unchanged by default', async () => {
    const fetchAccountAndBlockDetails = vi.mocked(
      (broadcaster as any).fetchAccountAndBlockDetails,
    )
    fetchAccountAndBlockDetails.mockRejectedValueOnce(
      new GeneralException(new Error('account inj1test not found')),
    )
    const prepareCosmosTxRequest = vi
      .spyOn(IndexerGrpcWeb3GwApi.prototype, 'prepareCosmosTxRequest')
      .mockRejectedValue(new Error('stop after gateway preparation'))
    const msg = makeFixedGasMessage()
    const toDirectSign = vi.spyOn(msg, 'toDirectSign')

    await expect(
      (broadcaster as any).broadcastDirectSignWithFeeDelegation({
        msgs: msg,
        ethereumAddress: '0x0000000000000000000000000000000000000001',
        injectiveAddress: 'inj1test',
      }),
    ).rejects.toThrow('stop after gateway preparation')

    expect(toDirectSign).not.toHaveBeenCalled()
    expect(prepareCosmosTxRequest).toHaveBeenCalledWith(
      expect.objectContaining({ estimateGas: true }),
    )
    expect(prepareCosmosTxRequest.mock.calls[0][0]).not.toHaveProperty(
      'gasLimit',
    )
  })
})

describe('MsgBroadcaster gateway sequence and onBroadcast', () => {
  const ethereumAddress = '0x0000000000000000000000000000000000000001'

  const createGatewayBroadcaster = () => {
    const walletStrategy = createMockWalletStrategy()

    walletStrategy.wallet = Wallet.PrivateKey
    ;(walletStrategy as any).signEip712TypedData = vi
      .fn()
      .mockResolvedValue('0xsignature')

    return new MsgBroadcaster({ network: Network.Devnet, walletStrategy })
  }

  const mockGateway = (txHash = 'GATEWAY_HASH') => {
    const prepareTxRequest = vi
      .spyOn(IndexerGrpcWeb3GwApi.prototype, 'prepareTxRequest')
      .mockResolvedValue({ data: '{}' } as any)
    const broadcastTxRequest = vi
      .spyOn(IndexerGrpcWeb3GwApi.prototype, 'broadcastTxRequest')
      .mockResolvedValue({ txHash } as any)

    return { prepareTxRequest, broadcastTxRequest }
  }

  it('passes the caller account details and skipSimulation to the gateway', async () => {
    const broadcaster = createGatewayBroadcaster()
    const { prepareTxRequest } = mockGateway()

    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockResolvedValue(makeTxResponse('GATEWAY_HASH'))

    await (broadcaster as any).broadcastEip712WithFeeDelegation({
      msgs: makeFixedGasMessage(),
      ethereumAddress,
      injectiveAddress: 'inj1test',
      latestHeight: 100,
      gas: { gas: 150_000 },
      skipGatewaySimulation: true,
      accountDetails: makeBaseAccount({ sequence: 7, accountNumber: 3 }),
    })

    expect(prepareTxRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        gasLimit: 150_000,
        estimateGas: false,
        skipSimulation: true,
        delegateFee: true,
        accountDetails: { sequence: 7, accountNumber: 3 },
      }),
    )
  })

  it('keeps gateway simulation and chain sequence by default', async () => {
    const broadcaster = createGatewayBroadcaster()
    const { prepareTxRequest } = mockGateway()

    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockResolvedValue(makeTxResponse('GATEWAY_HASH'))

    await (broadcaster as any).broadcastEip712WithFeeDelegation({
      msgs: makeFixedGasMessage(),
      ethereumAddress,
      injectiveAddress: 'inj1test',
      latestHeight: 100,
      gas: { gas: 150_000 },
    })

    const args = prepareTxRequest.mock.calls[0][0]

    expect(args.estimateGas).toBe(true)
    expect(args.skipSimulation).toBe(false)
    expect(args.delegateFee).toBe(false)
    expect(args.accountDetails).toBeUndefined()
    expect(args.gasLimit).not.toBe(150_000)
  })

  it('calls onBroadcast with the gateway tx hash before awaiting inclusion', async () => {
    const broadcaster = createGatewayBroadcaster()
    const order: string[] = []

    mockGateway('GATEWAY_HASH')
    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockImplementation(async () => {
      order.push('inclusion')

      return makeTxResponse('GATEWAY_HASH')
    })

    const onBroadcast = vi.fn((txHash: string) => {
      order.push(`synced:${txHash}`)
    })

    await (broadcaster as any).broadcastEip712WithFeeDelegation({
      msgs: makeFixedGasMessage(),
      ethereumAddress,
      injectiveAddress: 'inj1test',
      latestHeight: 100,
      onBroadcast,
    })

    expect(onBroadcast).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['synced:GATEWAY_HASH', 'inclusion'])
    expect(broadcaster.walletStrategy.emit).toHaveBeenCalledWith(
      WalletStrategyEmitterEventType.TransactionBroadcastSynced,
    )
  })

  it('ignores errors thrown by onBroadcast', async () => {
    const broadcaster = createGatewayBroadcaster()

    mockGateway('GATEWAY_HASH')
    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockResolvedValue(makeTxResponse('GATEWAY_HASH'))

    await expect(
      (broadcaster as any).broadcastEip712WithFeeDelegation({
        msgs: makeFixedGasMessage(),
        ethereumAddress,
        injectiveAddress: 'inj1test',
        latestHeight: 100,
        onBroadcast: () => {
          throw new Error('consumer bug')
        },
      }),
    ).resolves.toMatchObject({ txHash: 'GATEWAY_HASH' })
  })

  it('calls onBroadcast with the tx hash on the direct sign route', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
      simulateTx: false,
    })
    const onBroadcast = vi.fn()

    vi.mocked(broadcaster.walletStrategy.sendTransaction).mockImplementation(
      async (_tx: any, options: any) => {
        options.onBroadcast?.('DIRECT_HASH')

        return makeTxResponse('DIRECT_HASH')
      },
    )
    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'prepareTxInclusionWaiter',
    ).mockResolvedValue({
      wait: vi.fn().mockResolvedValue(makeTxResponse('DIRECT_HASH')),
      close: vi.fn(),
    })

    await broadcaster.broadcastV2({
      msgs: makeMessage(),
      injectiveAddress: 'inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z',
      accountDetails: makeBaseAccount() as any,
      latestHeight: 100,
      onBroadcast,
    })

    expect(onBroadcast).toHaveBeenCalledWith('DIRECT_HASH')
  })

  const mempoolFullError = () =>
    new TransactionException(new Error('mempool is full'), {
      contextModule: TransactionChainErrorModule.CosmosSdk,
      contextCode: ChainCosmosErrorCode.ErrMempoolIsFull,
    })

  const disableRetryDelay = (broadcaster: MsgBroadcaster) => {
    Object.values(broadcaster.retriesOnError).forEach((config) => {
      config.timeout = 0
    })
  }

  it('does not sign when the gateway refuses the required delegation', async () => {
    const broadcaster = createGatewayBroadcaster()

    vi.spyOn(
      IndexerGrpcWeb3GwApi.prototype,
      'prepareTxRequest',
    ).mockRejectedValue(
      new GeneralException(
        new Error(
          'explicitly requested fee delegation, but fee delegation is not available',
        ),
      ),
    )

    await expect(
      broadcaster.broadcastWithFeeDelegation({
        msgs: makeFixedGasMessage(),
        injectiveAddress: 'inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z',
        latestHeight: 100,
        gas: { gas: 10_000_000 },
        skipGatewaySimulation: true,
      }),
    ).rejects.toThrow('fee delegation is not available')
    expect(
      (broadcaster.walletStrategy as any).signEip712TypedData,
    ).not.toHaveBeenCalled()
  })

  it('routes a gateway retry after mempool full through onBroadcast and inclusion', async () => {
    const broadcaster = createGatewayBroadcaster()
    const order: string[] = []

    disableRetryDelay(broadcaster)
    vi.spyOn(
      IndexerGrpcWeb3GwApi.prototype,
      'prepareTxRequest',
    ).mockResolvedValue({ data: '{}' } as any)
    const broadcastTxRequest = vi
      .spyOn(IndexerGrpcWeb3GwApi.prototype, 'broadcastTxRequest')
      .mockRejectedValueOnce(mempoolFullError())
      .mockResolvedValueOnce({ txHash: 'RETRIED_HASH' } as any)
    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockImplementation(async () => {
      order.push('inclusion')

      return makeTxResponse('RETRIED_HASH')
    })

    const result = await (broadcaster as any).broadcastEip712WithFeeDelegation({
      msgs: makeFixedGasMessage(),
      ethereumAddress,
      injectiveAddress: 'inj1test',
      latestHeight: 100,
      onBroadcast: (txHash: string) => order.push(`synced:${txHash}`),
    })

    expect(broadcastTxRequest).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['synced:RETRIED_HASH', 'inclusion'])
    expect(result).toMatchObject({ txHash: 'RETRIED_HASH', height: 100 })
    expect(broadcaster.walletStrategy.emit).toHaveBeenCalledWith(
      WalletStrategyEmitterEventType.TransactionBroadcastEnd,
    )
  })

  it('routes a direct sign fee delegation retry through onBroadcast and inclusion', async () => {
    const walletStrategy = createMockWalletStrategy()
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy,
      simulateTx: false,
    })
    const order: string[] = []
    const close = vi.fn()

    disableRetryDelay(broadcaster)
    vi.spyOn(PublicKey, 'fromBase64').mockReturnValue({
      toAddress: () => ({ address: 'inj1feepayer' }),
      toBase64: () => 'mockFeePayerPubKeyBase64',
    } as any)
    vi.spyOn(ChainGrpcAuthApi.prototype, 'fetchAccount').mockResolvedValue({
      baseAccount: { accountNumber: 2, sequence: 3 },
    } as any)
    vi.spyOn(broadcaster as any, 'fetchFeePayerPubKey').mockResolvedValue(
      'mockFeePayerPubKeyBase64',
    )
    vi.spyOn(broadcaster as any, 'getTxWithSignersAndStdFee').mockResolvedValue(
      { txRaw: CosmosTxV1Beta1TxPb.TxRaw.create(), stdFee: {} },
    )
    vi.spyOn(broadcaster as any, 'prepareTxInclusionWaiter').mockResolvedValue({
      close,
      wait: vi.fn(),
    })
    vi.spyOn(
      broadcaster as any,
      'waitForPreparedTxInclusion',
    ).mockImplementation(async () => {
      order.push('inclusion')

      return makeTxResponse('RETRIED_HASH')
    })
    const broadcastCosmosTxRequest = vi
      .spyOn(IndexerGrpcWeb3GwApi.prototype, 'broadcastCosmosTxRequest')
      .mockRejectedValueOnce(mempoolFullError())
      .mockResolvedValueOnce({ txHash: 'RETRIED_HASH' } as any)

    const result = await (
      broadcaster as any
    ).broadcastDirectSignWithFeeDelegation({
      msgs: makeMessage(),
      ethereumAddress,
      injectiveAddress: 'inj1test',
      latestHeight: 100,
      accountDetails: makeBaseAccount(),
      onBroadcast: (txHash: string) => order.push(`synced:${txHash}`),
    })

    expect(broadcastCosmosTxRequest).toHaveBeenCalledTimes(2)
    expect(close).not.toHaveBeenCalled()
    expect(order).toEqual(['synced:RETRIED_HASH', 'inclusion'])
    expect(result).toMatchObject({ txHash: 'RETRIED_HASH', height: 100 })
  })

  it('does not resubmit when inclusion fails after the tx was accepted', async () => {
    const broadcaster = createGatewayBroadcaster()

    disableRetryDelay(broadcaster)
    const { broadcastTxRequest } = mockGateway('GATEWAY_HASH')

    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockRejectedValue(mempoolFullError())

    await expect(
      (broadcaster as any).broadcastEip712WithFeeDelegation({
        msgs: makeFixedGasMessage(),
        ethereumAddress,
        injectiveAddress: 'inj1test',
        latestHeight: 100,
      }),
    ).rejects.toThrow('mempool is full')
    expect(broadcastTxRequest).toHaveBeenCalledTimes(1)
  })

  it('ignores rejections from an async onBroadcast', async () => {
    const broadcaster = createGatewayBroadcaster()
    const unhandled = vi.fn()

    process.on('unhandledRejection', unhandled)
    mockGateway('GATEWAY_HASH')
    vi.spyOn(
      MsgBroadcaster.prototype as any,
      'waitForTxInclusion',
    ).mockResolvedValue(makeTxResponse('GATEWAY_HASH'))

    try {
      await expect(
        (broadcaster as any).broadcastEip712WithFeeDelegation({
          msgs: makeFixedGasMessage(),
          ethereumAddress,
          injectiveAddress: 'inj1test',
          latestHeight: 100,
          onBroadcast: async () => {
            throw new Error('async consumer bug')
          },
        }),
      ).resolves.toMatchObject({ txHash: 'GATEWAY_HASH' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('calls onBroadcast from broadcastWithFeePayerSig', async () => {
    const broadcaster = new MsgBroadcaster({
      network: Network.Devnet,
      walletStrategy: createMockWalletStrategy(),
    })
    const onBroadcast = vi.fn()

    vi.spyOn(PrivateKey, 'fromHex').mockReturnValue({
      toHex: () => '0x' + 'ab'.repeat(20),
      sign: vi.fn().mockResolvedValue(new Uint8Array(64)),
    } as any)
    vi.spyOn(TxGrpcApi.prototype, 'broadcast').mockImplementation(
      async (_txRaw, options) => {
        options?.onBroadcast?.('FEE_PAYER_HASH')

        return makeTxResponse('FEE_PAYER_HASH')
      },
    )

    await broadcaster.broadcastWithFeePayerSig({
      tx: makeValidTxRawBytes(),
      privateKey: '0x' + 'ab'.repeat(32),
      feePayerSig: 'bW9ja1NpZw==',
      accountNumber: 1,
      onBroadcast,
    })

    expect(onBroadcast).toHaveBeenCalledWith('FEE_PAYER_HASH')
  })
})
