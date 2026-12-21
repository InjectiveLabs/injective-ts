import { EvmChainId } from '@injectivelabs/ts-types'
import { PublicKey, PrivateKey } from '@injectivelabs/sdk-ts/core/accounts'
import { ofacList, safeBigIntStringify } from '@injectivelabs/sdk-ts/utils'
import { IndexerGrpcWeb3GwApi } from '@injectivelabs/sdk-ts/client/indexer'
import {
  isTestnet,
  isMainnet,
  getNetworkInfo,
  getNetworkEndpoints,
} from '@injectivelabs/networks'
import {
  ChainGrpcAuthApi,
  ChainGrpcTxFeesApi,
  ChainGrpcTendermintApi,
} from '@injectivelabs/sdk-ts/client/chain'
import {
  sleep,
  getStdFee,
  toBigNumber,
  isAbortError,
  DEFAULT_GAS_PRICE,
  DEFAULT_BLOCK_TIMEOUT_HEIGHT,
  DEFAULT_BLOCK_TIME_IN_SECONDS,
} from '@injectivelabs/utils'
import {
  hexToBuff,
  hexToBase64,
  hexToUint8Array,
  base64ToUint8Array,
  uint8ArrayToBase64,
  getGasOptionsBasedOnMessage,
  recoverTypedSignaturePubKey,
} from '@injectivelabs/sdk-ts/utils'
import {
  WalletException,
  GeneralException,
  isThrownException,
  UnspecifiedErrorCode,
  ChainCosmosErrorCode,
  TransactionException,
  TransactionChainErrorModule,
} from '@injectivelabs/exceptions'
import {
  Wallet,
  isCosmosWallet,
  WalletDeviceType,
  isEvmBrowserWallet,
  resolveEip712Version,
  isEip712V2OnlyWallet,
  createEip712StdSignDoc,
  isCosmosAminoOnlyWallet,
  getEthereumSignerAddress,
  getInjectiveSignerAddress,
  WalletStrategyEmitterEventType,
} from '@injectivelabs/wallet-base'
import {
  TxClient,
  TxGrpcApi,
  observeTx,
  SIGN_DIRECT,
  SIGN_EIP712,
  SIGN_EIP712_V2,
  createTxRawEIP712,
  createTransaction,
  getAminoStdSignDoc,
  getEip712TypedData,
  createWeb3Extension,
  CosmosTxV1Beta1TxPb,
  getEip712TypedDataV2,
  getTxObservationSignals,
  TxObservationAbortError,
  createTxRawFromSigResponse,
  createTransactionWithSigners,
} from '@injectivelabs/sdk-ts/core/tx'
import { checkIfTxRunOutOfGas } from '../utils/index.js'
import type { NetworkEndpoints } from '@injectivelabs/networks'
import type { ThrownException } from '@injectivelabs/exceptions'
import type { DirectSignResponse } from '@injectivelabs/sdk-ts/types'
import type { Wallet as WalletType } from '@injectivelabs/wallet-base'
import type { AuthBaseAccount } from '@injectivelabs/sdk-ts/client/chain'
import type {
  ChainId as ChainIdType,
  EvmChainId as EvmChainIdType,
} from '@injectivelabs/ts-types'
import type {
  TxResponse,
  TxInclusionWaiter,
  TxClientInclusionOptions,
  CreateTransactionWithSignersArgs,
} from '@injectivelabs/sdk-ts/core/tx'
import type BaseWalletStrategy from '../strategy/BaseWalletStrategy.js'
import type {
  MsgBroadcasterOptions,
  MsgBroadcasterTxOptions,
  MsgBroadcasterTxOptionsWithAddresses,
} from './types.js'

const getEthereumWalletPubKey = async <T>({
  pubKey,
  eip712TypedData,
  signature,
}: {
  pubKey?: string
  eip712TypedData: T
  signature: string
}) => {
  if (pubKey) {
    return pubKey
  }

  const recoveredPubKey = await recoverTypedSignaturePubKey(
    // TODO: fix type
    eip712TypedData as any,
    signature,
  )

  return hexToBase64(recoveredPubKey)
}

const defaultRetriesConfig = () => ({
  [`${TransactionChainErrorModule.CosmosSdk}-${ChainCosmosErrorCode.ErrMempoolIsFull}`]:
    {
      retries: 0,
      maxRetries: 10,
      timeout: 1000,
    },
})

/**
 * This class is used to broadcast transactions
 * using the WalletStrategy as a handler
 * for the sign/broadcast flow of the transactions
 *
 * Mainly used for building UI products
 */
export class MsgBroadcaster {
  public options: MsgBroadcasterOptions

  public walletStrategy: BaseWalletStrategy

  public endpoints: NetworkEndpoints

  public chainId: ChainIdType

  public txTimeout = DEFAULT_BLOCK_TIMEOUT_HEIGHT

  public simulateTx: boolean = true

  public useDynamicBaseFee: boolean = false

  public useFixedGas: boolean = false

  public txTimeoutOnFeeDelegation: boolean = false

  public eip712Version?: MsgBroadcasterOptions['eip712Version']

  public evmChainId?: EvmChainIdType

  public gasBufferCoefficient: number = 1.2

  public retriesOnError = defaultRetriesConfig()

  public httpHeaders?: Record<string, string>

  public txInclusion?: TxClientInclusionOptions

  constructor(options: MsgBroadcasterOptions) {
    const networkInfo = getNetworkInfo(options.network)

    this.options = options
    this.simulateTx =
      options.simulateTx !== undefined ? options.simulateTx : true
    this.useDynamicBaseFee =
      options.useDynamicBaseFee !== undefined
        ? options.useDynamicBaseFee
        : false
    this.useFixedGas =
      options.useFixedGas !== undefined ? options.useFixedGas : false
    this.txTimeout = options.txTimeout || DEFAULT_BLOCK_TIMEOUT_HEIGHT
    this.txTimeoutOnFeeDelegation =
      options.txTimeoutOnFeeDelegation !== undefined
        ? options.txTimeoutOnFeeDelegation
        : true
    this.eip712Version = options.eip712Version
    this.gasBufferCoefficient = options.gasBufferCoefficient || 1.2
    this.chainId = options.chainId || networkInfo.chainId
    this.evmChainId = options.evmChainId || networkInfo.evmChainId
    this.endpoints = options.endpoints || getNetworkEndpoints(options.network)
    this.walletStrategy = options.walletStrategy
    this.httpHeaders = options.httpHeaders
    this.txInclusion = options.txInclusion
  }

  setOptions(options: Partial<MsgBroadcasterOptions>) {
    this.simulateTx =
      options.simulateTx !== undefined ? options.simulateTx : this.simulateTx
    this.useDynamicBaseFee =
      options.useDynamicBaseFee !== undefined
        ? options.useDynamicBaseFee
        : this.useDynamicBaseFee
    this.useFixedGas =
      options.useFixedGas !== undefined ? options.useFixedGas : this.useFixedGas
    this.txTimeout =
      options.txTimeout !== undefined ? options.txTimeout : this.txTimeout
    this.txTimeoutOnFeeDelegation =
      options.txTimeoutOnFeeDelegation !== undefined
        ? options.txTimeoutOnFeeDelegation
        : this.txTimeoutOnFeeDelegation
    this.eip712Version =
      options.eip712Version !== undefined
        ? options.eip712Version
        : this.eip712Version
    this.txInclusion =
      options.txInclusion !== undefined ? options.txInclusion : this.txInclusion
  }

  private resolveGasOptions(
    msgs: MsgBroadcasterTxOptions['msgs'],
    gas?: number,
  ) {
    return getGasOptionsBasedOnMessage({
      msgs,
      gas,
      simulateTx: this.simulateTx,
      useFixedGas: this.useFixedGas,
      // shortcut: ante costs can vary, recalibrate fixed gas after QA measurements.
      fixedGasBufferCoefficient: isCosmosWallet(this.walletStrategy.wallet)
        ? 1.2
        : 1,
    })
  }

  async getEvmChainId(): Promise<EvmChainId | undefined> {
    const { walletStrategy } = this

    if (!isEvmBrowserWallet(walletStrategy.wallet)) {
      return this.evmChainId
    }

    const mainnetEvmIds = [
      EvmChainId.Mainnet,
      EvmChainId.MainnetEvm,
    ] as EvmChainId[]
    const testnetEvmIds = [
      EvmChainId.Sepolia,
      EvmChainId.TestnetEvm,
    ] as EvmChainId[]
    const devnetEvmIds = [
      EvmChainId.Sepolia,
      EvmChainId.DevnetEvm,
      EvmChainId.MainnetEvm,
      EvmChainId.TestnetEvm,
    ] as EvmChainId[]

    try {
      const chainId = await walletStrategy.getEthereumChainId()

      if (!chainId) {
        return this.evmChainId
      }

      const evmChainId = parseInt(chainId, 16) as EvmChainId

      if (isNaN(evmChainId)) {
        return this.evmChainId
      }

      if (
        (isMainnet(this.options.network) &&
          !mainnetEvmIds.includes(evmChainId)) ||
        (isTestnet(this.options.network) &&
          !testnetEvmIds.includes(evmChainId)) ||
        (!isMainnet(this.options.network) &&
          !isTestnet(this.options.network) &&
          !devnetEvmIds.includes(evmChainId))
      ) {
        throw new WalletException(
          new Error('Your selected network is incorrect'),
        )
      }

      return evmChainId
    } catch (e: any) {
      throw new WalletException(e)
    }
  }

  /**
   * Broadcasting the transaction using the client
   * side approach for both cosmos and ethereum native wallets
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async broadcast(tx: MsgBroadcasterTxOptions) {
    const { walletStrategy } = this
    const txWithAddresses = {
      ...tx,
      ethereumAddress: getEthereumSignerAddress(tx.injectiveAddress),
      injectiveAddress: getInjectiveSignerAddress(tx.injectiveAddress),
    } as MsgBroadcasterTxOptionsWithAddresses

    if (ofacList.includes(txWithAddresses.ethereumAddress)) {
      throw new GeneralException(
        new Error('You cannot execute this transaction'),
      )
    }

    try {
      return isCosmosWallet(walletStrategy.wallet)
        ? await this.broadcastDirectSign(txWithAddresses)
        : isEip712V2OnlyWallet(walletStrategy.wallet)
          ? await this.broadcastEip712V2(txWithAddresses)
          : await this.broadcastEip712(txWithAddresses)
    } catch (e) {
      return this.handleBroadcastError(e, tx)
    }
  }

  /**
   * Broadcasting the transaction using the client
   * side approach for both cosmos and ethereum native wallets
   * Note: using EIP712_V2 for Ethereum wallets
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async broadcastV2(tx: MsgBroadcasterTxOptions): Promise<TxResponse> {
    const { walletStrategy } = this

    const txWithAddresses = {
      ...tx,
      ethereumAddress: getEthereumSignerAddress(tx.injectiveAddress),
      injectiveAddress: getInjectiveSignerAddress(tx.injectiveAddress),
    } as MsgBroadcasterTxOptionsWithAddresses

    if (ofacList.includes(txWithAddresses.ethereumAddress)) {
      throw new GeneralException(
        new Error('You cannot execute this transaction'),
      )
    }

    try {
      return isCosmosWallet(walletStrategy.wallet)
        ? await this.broadcastDirectSign(txWithAddresses)
        : await this.broadcastEip712V2(txWithAddresses)
    } catch (e) {
      return this.handleBroadcastError(e, tx)
    }
  }

  /**
   * Broadcasting the transaction using the feeDelegation
   * support approach for both cosmos and ethereum native wallets
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async broadcastWithFeeDelegation(
    tx: MsgBroadcasterTxOptions,
  ): Promise<TxResponse> {
    const { walletStrategy } = this
    const txWithAddresses = {
      ...tx,
      ethereumAddress: getEthereumSignerAddress(tx.injectiveAddress),
      injectiveAddress: getInjectiveSignerAddress(tx.injectiveAddress),
    } as MsgBroadcasterTxOptionsWithAddresses

    if (ofacList.includes(txWithAddresses.ethereumAddress)) {
      throw new GeneralException(
        new Error('You cannot execute this transaction'),
      )
    }

    try {
      return isCosmosWallet(walletStrategy.wallet)
        ? await this.broadcastDirectSignWithFeeDelegation(txWithAddresses)
        : await this.broadcastEip712WithFeeDelegation(txWithAddresses)
    } catch (e) {
      return this.handleBroadcastError(e, tx)
    }
  }

  /**
   * Sign and broadcast a pre-built transaction whose fee payer signature
   * is already provided (e.g. from the RFQ executor / web3-gw `prepare`
   * endpoint). The taker is signed locally with the supplied private key.
   *
   * Autosign-only: the caller passes the autosign private key directly
   * (e.g. `sharedWalletStore.autoSign.privateKey`). We don't go through
   * `walletStrategy.signCosmosTransaction` because the PK strategy stubs
   * that out — and going through the wallet strategy would defeat the
   * point of autosign (no popups).
   *
   * @param tx Base64-encoded or raw `TxRaw` bytes returned by the prepare endpoint
   * @param feePayerSig Hex (`0x...`) or base64 fee payer signature
   * @param accountNumber Account number of the taker
   * @param privateKey Taker (autosign) private key — hex, with or without `0x`
   * @returns transaction response with txHash
   */
  async broadcastWithFeePayerSig({
    tx,
    privateKey,
    feePayerSig,
    accountNumber,
    txInclusion,
    onBroadcast,
    txTimeoutInBlocks: txTimeoutInBlocksParam,
  }: {
    privateKey: string
    feePayerSig: string
    accountNumber: number
    tx: Uint8Array | string
    txInclusion?: TxClientInclusionOptions
    txTimeoutInBlocks?: number // blocks to wait for tx to be included in a block
    onBroadcast?: MsgBroadcasterTxOptions['onBroadcast']
  }): Promise<TxResponse> {
    const { chainId, endpoints, walletStrategy } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(
      txTimeoutInBlocksParam,
    )

    const pk = PrivateKey.fromHex(privateKey)

    if (ofacList.includes(pk.toHex().toLowerCase())) {
      throw new GeneralException(
        new Error('You cannot execute this transaction'),
      )
    }

    const txBytes = typeof tx === 'string' ? base64ToUint8Array(tx) : tx
    const txRaw = CosmosTxV1Beta1TxPb.TxRaw.fromBinary(txBytes)

    try {
      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionPreparationStart,
      )

      const signDoc = CosmosTxV1Beta1TxPb.SignDoc.create({
        chainId,
        bodyBytes: txRaw.bodyBytes,
        authInfoBytes: txRaw.authInfoBytes,
        accountNumber: BigInt(accountNumber),
      })
      const signDocBytes = CosmosTxV1Beta1TxPb.SignDoc.toBinary(signDoc)
      const takerSig = await pk.sign(signDocBytes)

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionPreparationEnd,
      )

      const feePayerSigBytes = feePayerSig.startsWith('0x')
        ? hexToUint8Array(feePayerSig.slice(2))
        : base64ToUint8Array(feePayerSig)

      txRaw.signatures = [takerSig, feePayerSigBytes]

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastStart,
      )

      const txInclusionOptions = this.resolveTxInclusionOptions({ txInclusion })

      const txResponse = await new TxGrpcApi(endpoints.grpc).broadcast(txRaw, {
        broadcastEndpoint: endpoints.broadcastGrpc,
        txTimeout: txTimeoutInBlocks,
        ...txInclusionOptions,
        onBroadcast: (txHash) =>
          this.emitBroadcastSynced({ onBroadcast }, txHash),
      })

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastEnd,
      )

      if (txResponse.code !== 0) {
        throw new TransactionException(
          new Error(
            `Transaction failed - ${txResponse.rawLog} - ${txResponse.txHash}`,
          ),
          {
            code: UnspecifiedErrorCode,
            contextCode: txResponse.code,
            contextModule: txResponse.codespace,
          },
        )
      }

      return txResponse
    } catch (e) {
      return this.handleBroadcastError(e, { txInclusion })
    }
  }

  /**
   * The node accepted the tx into its mempool: emit the global event and
   * call the per-tx callback. A throwing callback must not turn a broadcast
   * tx into a failed one, so its error is dropped.
   */
  private emitBroadcastSynced(
    tx: Pick<MsgBroadcasterTxOptions, 'onBroadcast'>,
    txHash: string,
  ) {
    this.walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionBroadcastSynced,
    )

    try {
      const result: unknown = tx.onBroadcast?.(txHash)

      // An async callback fits the void type: drop its rejection too, without
      // waiting for it before inclusion is tracked.
      if (result instanceof Promise) {
        result.catch(() => undefined)
      }
    } catch {
      // Ignored: see the doc comment.
    }
  }

  /**
   * Submit a signed tx, retrying the submission alone on retryable errors
   * (mempool full). Inclusion errors never reach here, so an accepted tx is
   * never resubmitted.
   */
  private async submitWithRetry<T>(submit: () => Promise<T>): Promise<T> {
    try {
      return await submit()
    } catch (e) {
      if (isThrownException(e as Error)) {
        return await this.retryOnException(e as ThrownException, submit)
      }

      throw e
    }
  }

  private handleBroadcastError(
    error: unknown,
    tx?: Pick<MsgBroadcasterTxOptions, 'txInclusion'>,
  ): never {
    // A cancellation is either observation of a submitted tx, or an abort
    // caused by a signal we were given. Abort-shaped errors from wallets or
    // providers without that signal are failures.
    const isCancellation =
      error instanceof TxObservationAbortError ||
      (isAbortError(error) &&
        getTxObservationSignals(this.resolveTxInclusionOptions(tx)).some(
          (signal) => signal?.aborted,
        ))

    if (isCancellation) {
      // BroadcastEnd is used as inclusion confirmation by consumers. Local
      // cancellation needs a distinct terminal event, with the recovery error.
      this.walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionCancelled,
        error,
      )
      throw error
    }

    this.walletStrategy.emit(WalletStrategyEmitterEventType.TransactionFail)

    if (isThrownException(error as Error)) {
      throw error
    }

    throw new TransactionException(new Error(error as any))
  }

  /**
   * Prepare/sign/broadcast transaction using
   * Ethereum native wallets on the client side.
   *
   * Note: Gas estimation not available
   *
   * @param tx The transaction that needs to be broadcasted
   * @returns transaction hash
   */
  private async broadcastEip712(tx: MsgBroadcasterTxOptionsWithAddresses) {
    const { chainId, endpoints, walletStrategy } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]

    const [evmChainId, { baseAccount, latestHeight }] = await Promise.all([
      this.getEvmChainId(),
      this.fetchAccountAndBlockDetails({
        latestHeight: tx.latestHeight,
        timeoutHeight: tx.timeoutHeight,
        address: tx.injectiveAddress,
        existingAccountDetails: tx.accountDetails,
      }),
    ])

    if (!evmChainId) {
      throw new GeneralException(new Error('Please provide evmChainId'))
    }
    const timeoutHeight = this.resolveTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks,
    })
    const txTimeoutTimeInSeconds =
      txTimeoutInBlocks * DEFAULT_BLOCK_TIME_IN_SECONDS
    const txTimeoutTimeInMilliSeconds = txTimeoutTimeInSeconds * 1000

    const { gas, estimateGas } = this.resolveGasOptions(msgs, tx.gas?.gas)
    let stdFee = getStdFee({ ...tx.gas, gas })

    /**
     * Account has not been created on chain
     * and we cannot simulate the transaction
     * to estimate the gas
     **/
    if (!baseAccount.pubKey) {
      stdFee = await this.getStdFeeWithDynamicBaseFee(stdFee)
    } else {
      const { stdFee: simulatedStdFee } = await this.getTxWithSignersAndStdFee(
        {
          chainId,
          signMode: SIGN_EIP712,
          memo: tx.memo,
          message: msgs,
          timeoutHeight: timeoutHeight.toNumber(),
          signers: {
            pubKey: baseAccount.pubKey.key,
            accountNumber: baseAccount.accountNumber,
            sequence: baseAccount.sequence,
          },
          fee: stdFee,
        },
        estimateGas,
      )

      stdFee = simulatedStdFee
    }

    /** EIP712 for signing on Ethereum wallets */
    const eip712TypedData = getEip712TypedData({
      msgs,
      fee: stdFee,
      tx: {
        memo: tx.memo,
        accountNumber: baseAccount.accountNumber.toString(),
        sequence: baseAccount.sequence.toString(),
        timeoutHeight: timeoutHeight.toFixed(),
        chainId,
      },
      evmChainId,
    })

    /** Signing on Ethereum */
    const signature = await walletStrategy.signEip712TypedData(
      safeBigIntStringify(eip712TypedData),
      tx.ethereumAddress,
      { txTimeout: txTimeoutTimeInSeconds },
    )

    const pubKeyOrSignatureDerivedPubKey = await getEthereumWalletPubKey({
      pubKey: baseAccount.pubKey?.key,
      eip712TypedData,
      signature,
    })

    /** Preparing the transaction for client broadcasting */
    const { txRaw } = createTransaction({
      message: msgs,
      memo: tx.memo,
      signMode: SIGN_EIP712,
      fee: stdFee,
      pubKey: pubKeyOrSignatureDerivedPubKey,
      sequence: baseAccount.sequence,
      timeoutHeight: timeoutHeight.toNumber(),
      accountNumber: baseAccount.accountNumber,
      chainId,
    })

    const web3Extension = createWeb3Extension({
      evmChainId,
    })
    const txRawEip712 = createTxRawEIP712(txRaw, web3Extension)

    /** Append Signatures */
    txRawEip712.signatures = [hexToBuff(signature)]

    const inclusionWaiter = await this.prepareTxInclusionWaiter({
      tx,
      txRawOrSignResponse: txRawEip712,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    let response: TxResponse

    try {
      response = await walletStrategy.sendTransaction(txRawEip712, {
        chainId,
        endpoints,
        txTimeout: txTimeoutInBlocks,
        txInclusion: this.resolveTxInclusionOptions(tx),
        address: tx.injectiveAddress,
        onBroadcast: (txHash) => this.emitBroadcastSynced(tx, txHash),
      })
    } catch (e) {
      inclusionWaiter.close()
      throw e
    }

    const confirmedTx = await this.waitForPreparedTxInclusion({
      tx,
      inclusionWaiter,
      responseTxHash: response.txHash,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    walletStrategy.emit(WalletStrategyEmitterEventType.TransactionBroadcastEnd)

    return confirmedTx
  }

  /**
   * Prepare/sign/broadcast transaction using
   * Ethereum native wallets on the client side.
   *
   * Note: Gas estimation not available
   *
   * @param tx The transaction that needs to be broadcasted
   * @returns transaction hash
   */
  private async broadcastEip712V2(
    tx: MsgBroadcasterTxOptionsWithAddresses,
  ): Promise<TxResponse> {
    const { chainId, endpoints, walletStrategy } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]

    const [evmChainId, { baseAccount, latestHeight }] = await Promise.all([
      this.getEvmChainId(),
      this.fetchAccountAndBlockDetails({
        latestHeight: tx.latestHeight,
        timeoutHeight: tx.timeoutHeight,
        address: tx.injectiveAddress,
        existingAccountDetails: tx.accountDetails,
      }),
    ])

    if (!evmChainId) {
      throw new GeneralException(new Error('Please provide evmChainId'))
    }

    const timeoutHeight = this.resolveTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks,
    })
    const txTimeoutTimeInSeconds =
      txTimeoutInBlocks * DEFAULT_BLOCK_TIME_IN_SECONDS
    const txTimeoutTimeInMilliSeconds = txTimeoutTimeInSeconds * 1000

    const { gas, estimateGas } = this.resolveGasOptions(msgs, tx.gas?.gas)
    let stdFee = getStdFee({ ...tx.gas, gas })

    /**
     * Account has not been created on chain
     * and we cannot simulate the transaction
     * to estimate the gas
     **/
    if (!baseAccount.pubKey) {
      stdFee = await this.getStdFeeWithDynamicBaseFee(stdFee)
    } else {
      const { stdFee: simulatedStdFee } = await this.getTxWithSignersAndStdFee(
        {
          chainId,
          signMode: SIGN_EIP712_V2,
          memo: tx.memo,
          message: msgs,
          timeoutHeight: timeoutHeight.toNumber(),
          signers: {
            pubKey: baseAccount.pubKey.key,
            sequence: baseAccount.sequence,
            accountNumber: baseAccount.accountNumber,
          },
          fee: stdFee,
        },
        estimateGas,
      )

      stdFee = simulatedStdFee
    }

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationStart,
    )

    /** EIP712 for signing on Ethereum wallets */
    const eip712TypedData = getEip712TypedDataV2({
      msgs,
      fee: stdFee,
      tx: {
        memo: tx.memo,
        accountNumber: baseAccount.accountNumber.toString(),
        sequence: baseAccount.sequence.toString(),
        timeoutHeight: timeoutHeight.toFixed(),
        chainId,
      },
      evmChainId,
    })

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationEnd,
    )

    /** Signing on Ethereum */
    const signature = await walletStrategy.signEip712TypedData(
      safeBigIntStringify(eip712TypedData),
      tx.ethereumAddress,
      { txTimeout: txTimeoutTimeInSeconds },
    )

    const pubKeyOrSignatureDerivedPubKey = await getEthereumWalletPubKey({
      pubKey: baseAccount.pubKey?.key,
      eip712TypedData,
      signature,
    })

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionBroadcastStart,
    )

    const { txRaw } = createTransaction({
      message: msgs,
      memo: tx.memo,
      signMode: SIGN_EIP712_V2,
      fee: stdFee,
      pubKey: pubKeyOrSignatureDerivedPubKey,
      sequence: baseAccount.sequence,
      timeoutHeight: timeoutHeight.toNumber(),
      accountNumber: baseAccount.accountNumber,
      chainId,
    })

    const web3Extension = createWeb3Extension({
      evmChainId,
    })
    const txRawEip712 = createTxRawEIP712(txRaw, web3Extension)

    /** Append Signatures */
    txRawEip712.signatures = [hexToBuff(signature)]

    const inclusionWaiter = await this.prepareTxInclusionWaiter({
      tx,
      timeout: txTimeoutTimeInMilliSeconds,
      txRawOrSignResponse: txRawEip712,
    })

    let response: TxResponse

    try {
      response = await walletStrategy.sendTransaction(txRawEip712, {
        chainId,
        endpoints,
        txTimeout: txTimeoutInBlocks,
        txInclusion: this.resolveTxInclusionOptions(tx),
        address: tx.injectiveAddress,
        onBroadcast: (txHash) => this.emitBroadcastSynced(tx, txHash),
      })
    } catch (e) {
      inclusionWaiter.close()
      throw e
    }

    const confirmedTx = await this.waitForPreparedTxInclusion({
      tx,
      inclusionWaiter,
      responseTxHash: response.txHash,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    walletStrategy.emit(WalletStrategyEmitterEventType.TransactionBroadcastEnd)

    return confirmedTx
  }

  /**
   * Prepare/sign/broadcast transaction using
   * Ethereum native wallets using the Web3Gateway.
   *
   * @param tx The transaction that needs to be broadcasted
   * @returns transaction hash
   */
  private async broadcastEip712WithFeeDelegation(
    tx: MsgBroadcasterTxOptionsWithAddresses,
  ): Promise<TxResponse> {
    const { endpoints, httpHeaders, walletStrategy, txTimeoutOnFeeDelegation } =
      this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]
    const web3Msgs = msgs.map((msg) => msg.toWeb3())

    const evmChainId = await this.getEvmChainId()

    if (!evmChainId) {
      throw new GeneralException(new Error('Please provide evmChainId'))
    }

    const transactionApi = new IndexerGrpcWeb3GwApi(
      endpoints.web3gw || endpoints.indexer,
    )

    if (httpHeaders) {
      transactionApi.setMetadata(httpHeaders)
    }

    const txTimeoutTimeInSeconds =
      txTimeoutInBlocks * DEFAULT_BLOCK_TIME_IN_SECONDS
    const txTimeoutTimeInMilliSeconds = txTimeoutTimeInSeconds * 1000

    let timeoutHeight = this.resolveOptionalTimeoutHeight({
      tx,
      latestHeight: tx.latestHeight,
      txTimeoutInBlocks,
    })

    if (timeoutHeight === undefined && txTimeoutOnFeeDelegation) {
      const latestBlock = await new ChainGrpcTendermintApi(
        endpoints.grpc,
      ).fetchLatestBlock()

      const latestHeight = latestBlock!.header!.height.toString()

      timeoutHeight = this.resolveTimeoutHeight({
        tx,
        latestHeight,
        txTimeoutInBlocks,
      })
    }

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationStart,
    )

    const skipSimulation = tx.skipGatewaySimulation === true
    const { gasLimit, estimateGas } = this.resolveGasOptions(
      msgs,
      this.useFixedGas || skipSimulation ? tx.gas?.gas : undefined,
    )
    const prepareTxResponse = await transactionApi.prepareTxRequest({
      timeoutHeight: timeoutHeight?.toNumber(),
      memo: tx.memo,
      message: web3Msgs,
      address: tx.ethereumAddress,
      chainId: evmChainId,
      gasLimit,
      estimateGas: estimateGas && !skipSimulation,
      skipSimulation,
      /**
       * Without simulation the gateway drops delegation for gas above its
       * fee payer maximum. Require it, so the signer never pays unknowingly.
       */
      delegateFee: skipSimulation,
      accountDetails: tx.accountDetails && {
        sequence: tx.accountDetails.sequence,
        accountNumber: tx.accountDetails.accountNumber,
      },
      eip712Version: resolveEip712Version(
        walletStrategy.wallet,
        this.eip712Version,
      ),
    })

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationEnd,
    )

    const signature = await walletStrategy.signEip712TypedData(
      prepareTxResponse.data,
      tx.ethereumAddress,
      { txTimeout: txTimeoutTimeInSeconds },
    )

    const broadcast = async () =>
      await transactionApi.broadcastTxRequest({
        signature,
        message: web3Msgs,
        txResponse: prepareTxResponse,
        chainId: evmChainId,
      })

    try {
      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastStart,
      )

      const response = await this.submitWithRetry(broadcast)

      this.emitBroadcastSynced(tx, response.txHash)

      const confirmedTx = await this.waitForTxInclusion({
        tx,
        txHash: response.txHash,
        timeout: txTimeoutTimeInMilliSeconds,
      })

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastEnd,
      )

      return confirmedTx
    } catch (e) {
      const error = e as any

      if (isThrownException(error)) {
        const exception = error as ThrownException

        /**
         * First MsgExec transaction with a PrivateKey wallet
         * always runs out of gas for some reason, temporary solution
         * to just broadcast the transaction twice
         **/
        if (
          (
            [Wallet.PrivateKey, Wallet.PrivateKeyCosmos] as WalletType[]
          ).includes(walletStrategy.wallet) &&
          checkIfTxRunOutOfGas(exception)
        ) {
          /**
           * The caller manages the sequence: the failed tx used it up, so
           * signing again with the same account details can't succeed.
           */
          if (tx.accountDetails) {
            throw e
          }

          /** Account Details * */
          const accountDetails = await new ChainGrpcAuthApi(
            endpoints.grpc,
          ).fetchAccount(tx.injectiveAddress)
          const { baseAccount } = accountDetails

          /** We only do it on the first account tx fail */
          if (baseAccount.sequence > 1) {
            throw e
          }

          return await this.broadcastEip712WithFeeDelegation(tx)
        }
      }

      throw e
    }
  }

  /**
   * Prepare/sign/broadcast transaction using
   * Cosmos native wallets on the client side.
   *
   * @param tx The transaction that needs to be broadcasted
   * @returns transaction hash
   */
  private async broadcastDirectSign(
    tx: MsgBroadcasterTxOptionsWithAddresses,
  ): Promise<TxResponse> {
    const { chainId, endpoints, walletStrategy } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]

    /**
     * When using Ledger with Keplr/Leap we have
     * to send EIP712 to sign on Keplr/Leap
     */
    if (
      ([Wallet.Keplr, Wallet.Leap] as WalletType[]).includes(
        walletStrategy.getWallet(),
      )
    ) {
      const walletDeviceType = await walletStrategy.getWalletDeviceType()
      const isLedgerConnected = walletDeviceType === WalletDeviceType.Hardware

      if (isLedgerConnected) {
        return this.experimentalBroadcastWalletThroughLedger(tx)
      }
    }

    const [{ baseAccount, latestHeight }, pubKey] = await Promise.all([
      this.fetchAccountAndBlockDetails({
        latestHeight: tx.latestHeight,
        timeoutHeight: tx.timeoutHeight,
        address: tx.injectiveAddress,
        existingAccountDetails: tx.accountDetails,
      }),
      walletStrategy.getPubKey(tx.injectiveAddress),
    ])
    const timeoutHeight = this.resolveTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks,
    })
    const txTimeoutTimeInSeconds =
      txTimeoutInBlocks * DEFAULT_BLOCK_TIME_IN_SECONDS
    const txTimeoutTimeInMilliSeconds = txTimeoutTimeInSeconds * 1000

    const signMode = isCosmosAminoOnlyWallet(walletStrategy.wallet)
      ? SIGN_EIP712
      : SIGN_DIRECT
    const { gas, estimateGas } = this.resolveGasOptions(msgs, tx.gas?.gas)

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationStart,
    )

    /** Prepare the Transaction * */
    const { txRaw } = await this.getTxWithSignersAndStdFee(
      {
        chainId,
        signMode,
        memo: tx.memo,
        message: msgs,
        timeoutHeight: timeoutHeight.toNumber(),
        signers: {
          pubKey,
          accountNumber: baseAccount.accountNumber,
          sequence: baseAccount.sequence,
        },
        fee: getStdFee({ ...tx.gas, gas }),
      },
      estimateGas,
    )

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationEnd,
    )

    /** Ledger using Cosmos app only allows signing amino docs */
    if (isCosmosAminoOnlyWallet(walletStrategy.wallet)) {
      const aminoSignDoc = getAminoStdSignDoc({
        ...tx,
        ...baseAccount,
        msgs,
        chainId,
        gas: gas || tx.gas?.gas?.toString(),
        timeoutHeight: timeoutHeight.toFixed(),
      })

      const signResponse = await walletStrategy.signAminoCosmosTransaction({
        signDoc: aminoSignDoc,
        address: tx.injectiveAddress,
      })

      txRaw.signatures = [base64ToUint8Array(signResponse.signature.signature)]

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastStart,
      )

      const inclusionWaiter = await this.prepareTxInclusionWaiter({
        tx,
        txRawOrSignResponse: txRaw,
        timeout: txTimeoutTimeInMilliSeconds,
      })

      let response: TxResponse

      try {
        response = await walletStrategy.sendTransaction(txRaw, {
          chainId,
          endpoints,
          address: tx.injectiveAddress,
          txTimeout: txTimeoutInBlocks,
          txInclusion: this.resolveTxInclusionOptions(tx),
          onBroadcast: (txHash) => this.emitBroadcastSynced(tx, txHash),
        })
      } catch (e) {
        inclusionWaiter.close()
        throw e
      }

      const confirmedTx = await this.waitForPreparedTxInclusion({
        tx,
        inclusionWaiter,
        timeout: txTimeoutTimeInMilliSeconds,
        responseTxHash: response.txHash,
      })

      walletStrategy.emit(
        WalletStrategyEmitterEventType.TransactionBroadcastEnd,
      )

      return confirmedTx
    }

    const directSignResponse = (await walletStrategy.signCosmosTransaction({
      txRaw,
      chainId,
      address: tx.injectiveAddress,
      accountNumber: baseAccount.accountNumber,
    })) as DirectSignResponse

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionBroadcastStart,
    )

    const inclusionWaiter = await this.prepareTxInclusionWaiter({
      tx,
      timeout: txTimeoutTimeInMilliSeconds,
      txRawOrSignResponse: directSignResponse,
    })

    let response: TxResponse

    try {
      response = await walletStrategy.sendTransaction(directSignResponse, {
        chainId,
        endpoints,
        txTimeout: txTimeoutInBlocks,
        txInclusion: this.resolveTxInclusionOptions(tx),
        address: tx.injectiveAddress,
        onBroadcast: (txHash) => this.emitBroadcastSynced(tx, txHash),
      })
    } catch (e) {
      inclusionWaiter.close()
      throw e
    }

    const confirmedTx = await this.waitForPreparedTxInclusion({
      tx,
      inclusionWaiter,
      responseTxHash: response.txHash,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    walletStrategy.emit(WalletStrategyEmitterEventType.TransactionBroadcastEnd)

    return confirmedTx
  }

  /**
   * We use this method only when we want to broadcast a transaction using Ledger on Keplr/Leap for Injective
   *
   * Note: Gas estimation not available
   * @param tx the transaction that needs to be broadcasted
   */
  private async experimentalBroadcastWalletThroughLedger(
    tx: MsgBroadcasterTxOptionsWithAddresses,
  ) {
    const { chainId, endpoints, evmChainId, walletStrategy } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]

    /**
     * We can only use this method
     * when Ledger is connected through Keplr
     */
    if (
      ([Wallet.Keplr, Wallet.Leap] as WalletType[]).includes(
        walletStrategy.getWallet(),
      )
    ) {
      const walletDeviceType = await walletStrategy.getWalletDeviceType()
      const isLedgerConnected = walletDeviceType === WalletDeviceType.Hardware

      if (!isLedgerConnected) {
        throw new GeneralException(
          new Error(
            `This method can only be used when Ledger is connected through ${walletStrategy.getWallet()}`,
          ),
        )
      }
    }

    if (!evmChainId) {
      throw new GeneralException(new Error('Please provide evmChainId'))
    }

    const cosmosWallet = walletStrategy.getCosmosWallet(chainId)

    const [{ baseAccount, latestHeight }, pubKey] = await Promise.all([
      this.fetchAccountAndBlockDetails({
        latestHeight: tx.latestHeight,
        timeoutHeight: tx.timeoutHeight,
        address: tx.injectiveAddress,
        existingAccountDetails: tx.accountDetails,
      }),
      walletStrategy.getPubKey(),
    ])
    const timeoutHeight = this.resolveTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks,
    })

    const { gas, estimateGas } = this.resolveGasOptions(msgs, tx.gas?.gas)

    /** EIP712 for signing on Ethereum wallets */
    const eip712TypedData = getEip712TypedData({
      msgs,
      fee: await this.getStdFeeWithDynamicBaseFee({ ...tx.gas, gas }),
      tx: {
        chainId,
        memo: tx.memo,
        timeoutHeight: timeoutHeight.toFixed(),
        sequence: baseAccount.sequence.toString(),
        accountNumber: baseAccount.accountNumber.toString(),
      },
      evmChainId,
    })

    const aminoSignResponse = await cosmosWallet.signEIP712CosmosTx({
      eip712: eip712TypedData,
      signDoc: createEip712StdSignDoc({
        ...tx,
        ...baseAccount,
        msgs,
        chainId,
        gas: gas || tx.gas?.gas?.toString(),
        timeoutHeight: timeoutHeight.toFixed(),
      }),
    })

    /**
     * Create TxRaw from the signed tx that we
     * get as a response in case the user changed the fee/memo
     * on the Keplr popup
     */
    const { txRaw } = createTransaction({
      pubKey,
      chainId,
      message: msgs,
      signMode: SIGN_EIP712,
      memo: aminoSignResponse.signed.memo,
      fee: aminoSignResponse.signed.fee,
      sequence: parseInt(aminoSignResponse.signed.sequence, 10),
      accountNumber: parseInt(aminoSignResponse.signed.account_number, 10),
      timeoutHeight: parseInt(
        (aminoSignResponse.signed as any).timeout_height,
        10,
      ),
    })

    /** Preparing the transaction for client broadcasting */
    const web3Extension = createWeb3Extension({
      evmChainId,
    })
    const txRawEip712 = createTxRawEIP712(txRaw, web3Extension)

    if (estimateGas) {
      await this.simulateTxRaw(txRawEip712)
    }

    /** Append Signatures */
    const signatureBuff = base64ToUint8Array(
      aminoSignResponse.signature.signature,
    )
    txRawEip712.signatures = [signatureBuff]

    /** Broadcast the transaction */
    const response = await new TxGrpcApi(endpoints.grpc).broadcast(
      txRawEip712,
      {
        broadcastEndpoint: endpoints.broadcastGrpc,
        txTimeout: txTimeoutInBlocks,
        ...this.resolveTxInclusionOptions(tx),
        onBroadcast: (txHash) => this.emitBroadcastSynced(tx, txHash),
      },
    )

    if (response.code !== 0) {
      throw new TransactionException(new Error(response.rawLog), {
        code: UnspecifiedErrorCode,
        contextCode: response.code,
        contextModule: response.codespace,
      })
    }

    walletStrategy.emit(WalletStrategyEmitterEventType.TransactionBroadcastEnd)

    return response
  }

  /**
   * Prepare/sign/broadcast transaction using
   * Cosmos native wallets using the Web3Gateway.
   *
   * @param tx The transaction that needs to be broadcasted
   * @returns transaction hashR
   */
  private async broadcastDirectSignWithFeeDelegation(
    tx: MsgBroadcasterTxOptionsWithAddresses,
  ): Promise<TxResponse> {
    const {
      options,
      chainId,
      endpoints,
      httpHeaders,
      walletStrategy,
      txTimeoutOnFeeDelegation,
    } = this
    const txTimeoutInBlocks = this.resolveTimeoutInBlocks(tx.txTimeoutInBlocks)
    const msgs = Array.isArray(tx.msgs) ? tx.msgs : [tx.msgs]

    /**
     * We can only use this method when Keplr is connected
     * with ledger
     */
    if (walletStrategy.getWallet() === Wallet.Keplr) {
      const walletDeviceType = await walletStrategy.getWalletDeviceType()
      const isLedgerConnectedOnKeplr =
        walletDeviceType === WalletDeviceType.Hardware

      if (isLedgerConnectedOnKeplr) {
        throw new GeneralException(
          new Error(
            'Keplr + Ledger is not available with fee delegation. Connect with Ledger directly.',
          ),
        )
      }
    }

    const cosmosWallet = await walletStrategy.getCosmosWallet(chainId)
    const feePayerPubKey = await this.fetchFeePayerPubKey(
      options.feePayerPubKey,
    )
    const feePayerPublicKey = PublicKey.fromBase64(feePayerPubKey)
    const feePayer = feePayerPublicKey.toAddress().address

    const transactionApi = new IndexerGrpcWeb3GwApi(
      endpoints.web3gw || endpoints.indexer,
    )

    if (httpHeaders) {
      transactionApi.setMetadata(httpHeaders)
    }

    const fetchAccountBlockDetails = async () => {
      try {
        const { baseAccount, latestHeight } =
          await this.fetchAccountAndBlockDetails({
            latestHeight: tx.latestHeight,
            timeoutHeight: tx.timeoutHeight,
            address: tx.injectiveAddress,
            existingAccountDetails: tx.accountDetails,
          })

        return { baseAccount, latestHeight }
      } catch (e) {
        const error = e as ThrownException

        if (
          isThrownException(error) &&
          error.message
            .toLowerCase()
            .includes(`account ${tx.injectiveAddress} not found`)
        ) {
          const fixedGasOptions = this.useFixedGas
            ? this.resolveGasOptions(msgs, tx.gas?.gas)
            : undefined
          await transactionApi.prepareCosmosTxRequest({
            address: tx.injectiveAddress,
            message: msgs.map((msg) => msg.toWeb3Gw()),
            memo: tx.memo,
            ...(fixedGasOptions && {
              gasLimit: fixedGasOptions.gasLimit,
            }),
            estimateGas: fixedGasOptions?.estimateGas ?? this.simulateTx,
          })

          const { baseAccount, latestHeight } =
            await this.fetchAccountAndBlockDetails({
              latestHeight: tx.latestHeight,
              timeoutHeight: tx.timeoutHeight,
              address: tx.injectiveAddress,
            })

          return { baseAccount, latestHeight }
        }

        throw e
      }
    }

    const chainGrpcAuthApi = new ChainGrpcAuthApi(endpoints.grpc)

    if (httpHeaders) {
      chainGrpcAuthApi.setMetadata(httpHeaders)
    }

    const [accountBlockDetails, feePayerAccountDetails, pubKey] =
      await Promise.all([
        fetchAccountBlockDetails(),
        chainGrpcAuthApi.fetchAccount(feePayer),
        walletStrategy.getPubKey(),
      ])
    const { baseAccount, latestHeight } = accountBlockDetails
    const { baseAccount: feePayerBaseAccount } = feePayerAccountDetails

    const timeoutHeight = this.resolveTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks: txTimeoutOnFeeDelegation
        ? txTimeoutInBlocks
        : DEFAULT_BLOCK_TIMEOUT_HEIGHT,
    })
    const txTimeoutTimeInSeconds =
      txTimeoutInBlocks * DEFAULT_BLOCK_TIME_IN_SECONDS
    const txTimeoutTimeInMilliSeconds = txTimeoutTimeInSeconds * 1000

    const { gas, estimateGas } = this.resolveGasOptions(msgs, tx.gas?.gas)

    /** Prepare the Transaction * */
    const { txRaw } = await this.getTxWithSignersAndStdFee(
      {
        chainId,
        memo: tx.memo,
        message: msgs,
        timeoutHeight: timeoutHeight.toNumber(),
        signers: [
          {
            pubKey,
            accountNumber: baseAccount.accountNumber,
            sequence: baseAccount.sequence,
          },
          {
            pubKey: feePayerPublicKey.toBase64(),
            accountNumber: feePayerBaseAccount.accountNumber,
            sequence: feePayerBaseAccount.sequence,
          },
        ],
        fee: getStdFee({ ...tx.gas, gas, payer: feePayer }),
      },
      estimateGas,
    )

    // Temporary remove tx gas check because Keplr doesn't recognize feePayer
    if (cosmosWallet?.disableGasCheck) {
      cosmosWallet.disableGasCheck(chainId)
    }

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationStart,
    )

    const directSignResponse = (await walletStrategy.signCosmosTransaction({
      txRaw,
      chainId,
      address: tx.injectiveAddress,
      accountNumber: baseAccount.accountNumber,
    })) as DirectSignResponse

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionPreparationEnd,
    )

    const signedTxRaw = createTxRawFromSigResponse(directSignResponse)
    const broadcast = async () =>
      await transactionApi.broadcastCosmosTxRequest({
        txRaw: signedTxRaw,
        address: tx.injectiveAddress,
        signature: directSignResponse.signature.signature,
        pubKey: directSignResponse.signature.pub_key || {
          value: pubKey,
          type: '/injective.crypto.v1beta1.ethsecp256k1.PubKey',
        },
      })

    walletStrategy.emit(
      WalletStrategyEmitterEventType.TransactionBroadcastStart,
    )

    const inclusionWaiter = await this.prepareTxInclusionWaiter({
      tx,
      txRawOrSignResponse: signedTxRaw,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    let response: Awaited<ReturnType<typeof broadcast>>

    try {
      response = await this.submitWithRetry(broadcast)
    } catch (e) {
      inclusionWaiter.close()
      throw e
    }

    this.emitBroadcastSynced(tx, response.txHash)

    // Re-enable tx gas check removed above
    if (cosmosWallet?.enableGasCheck) {
      cosmosWallet.enableGasCheck(chainId)
    }

    const confirmedTx = await this.waitForPreparedTxInclusion({
      tx,
      inclusionWaiter,
      responseTxHash: response.txHash,
      timeout: txTimeoutTimeInMilliSeconds,
    })

    walletStrategy.emit(WalletStrategyEmitterEventType.TransactionBroadcastEnd)

    return confirmedTx
  }

  /**
   * Fetch the fee payer's pub key from the web3 gateway
   *
   * Returns a base64 version of it
   */
  private async fetchFeePayerPubKey(existingFeePayerPubKey?: string) {
    if (existingFeePayerPubKey) {
      return existingFeePayerPubKey
    }

    const { endpoints, httpHeaders } = this

    const transactionApi = new IndexerGrpcWeb3GwApi(
      endpoints.web3gw || endpoints.indexer,
    )

    if (httpHeaders) {
      transactionApi.setMetadata(httpHeaders)
    }

    const response = await transactionApi.fetchFeePayer()

    if (!response.feePayerPubKey) {
      throw new GeneralException(new Error('Please provide a feePayerPubKey'))
    }

    if (
      response.feePayerPubKey.key.startsWith('0x') ||
      response.feePayerPubKey.key.length === 66
    ) {
      return uint8ArrayToBase64(hexToUint8Array(response.feePayerPubKey.key))
    }

    return response.feePayerPubKey.key
  }

  private async getStdFeeWithDynamicBaseFee(
    args?:
      | string
      | {
          granter?: string
          feePayer?: string
          gasPrice?: string
          gas?: string | number
        },
  ) {
    const { endpoints, useDynamicBaseFee } = this

    if (!useDynamicBaseFee) {
      return getStdFee(args)
    }

    const client = new ChainGrpcTxFeesApi(endpoints.grpc)
    let baseFee = DEFAULT_GAS_PRICE

    try {
      const response = await client.fetchEipBaseFee()
      baseFee = Number(response?.baseFee || DEFAULT_GAS_PRICE)
    } catch {}

    if (!args) {
      return getStdFee(baseFee ? { gasPrice: baseFee } : {})
    }

    if (typeof args === 'string') {
      return getStdFee({
        ...(baseFee && {
          gasPrice: toBigNumber(baseFee).toFixed(),
        }),
        gas: args,
      })
    }

    return getStdFee({
      ...args,
      ...(baseFee && {
        gasPrice: toBigNumber(baseFee).toFixed(),
      }),
    })
  }

  /**
   * In case we don't want to simulate the transaction
   * we get the gas limit based on the message type.
   *
   * If we want to simulate the transaction we set the
   * gas limit based on the simulation and add a small multiplier
   * to be safe (factor of 1.2 as default)
   */
  private async getTxWithSignersAndStdFee(
    args: Omit<CreateTransactionWithSignersArgs, 'fee'> & {
      fee: ReturnType<typeof getStdFee>
    },
    estimateGas = this.simulateTx,
  ) {
    if (!estimateGas) {
      const stdFee = await this.getStdFeeWithDynamicBaseFee(args.fee)

      return {
        ...createTransactionWithSigners({
          ...args,
          fee: this.useFixedGas ? stdFee : args.fee,
        }),
        stdFee,
      }
    }

    const result = await this.simulateTxWithSigners(args)

    if (!result.gasInfo?.gasUsed) {
      return {
        ...createTransactionWithSigners(args),
        stdFee: await this.getStdFeeWithDynamicBaseFee(args.fee),
      }
    }

    const stdGasFee = {
      ...(await this.getStdFeeWithDynamicBaseFee({
        ...getStdFee(args.fee),
        gas: toBigNumber(result.gasInfo.gasUsed)
          .times(this.gasBufferCoefficient)
          .toFixed(),
      })),
    }

    return {
      ...createTransactionWithSigners({
        ...args,
        fee: stdGasFee,
      }),
      stdFee: stdGasFee,
    }
  }

  /**
   * Create TxRaw and simulate it
   */
  private async simulateTxRaw(txRaw: CosmosTxV1Beta1TxPb.TxRaw) {
    const { endpoints, httpHeaders } = this

    txRaw.signatures = [new Uint8Array(0)]

    const client = new TxGrpcApi(endpoints.grpc)

    if (httpHeaders) {
      client.setMetadata(httpHeaders)
    }

    const simulationResponse = await client.simulate(txRaw)

    return simulationResponse
  }

  /**
   * Create TxRaw and simulate it
   */
  private async simulateTxWithSigners(args: CreateTransactionWithSignersArgs) {
    const { endpoints, httpHeaders } = this
    const { txRaw } = createTransactionWithSigners(args)

    txRaw.signatures = Array(
      Array.isArray(args.signers) ? args.signers.length : 1,
    ).fill(new Uint8Array(0))

    const client = new TxGrpcApi(endpoints.grpc)

    if (httpHeaders) {
      client.setMetadata(httpHeaders)
    }

    const simulationResponse = await client.simulate(txRaw)

    return simulationResponse
  }

  private async retryOnException<T>(
    exception: ThrownException,
    retryLogic: () => Promise<T>,
  ): Promise<any> {
    const errorsToRetry = Object.keys(this.retriesOnError)
    const errorKey =
      `${exception.contextModule}-${exception.contextCode}` as keyof typeof this.retriesOnError

    if (!errorsToRetry.includes(errorKey as string)) {
      throw exception
    }

    const retryConfig = this.retriesOnError[errorKey]

    if (retryConfig.retries >= retryConfig.maxRetries) {
      this.retriesOnError = defaultRetriesConfig()

      throw exception
    }

    await sleep(retryConfig.timeout)

    try {
      retryConfig.retries += 1

      return await retryLogic()
    } catch (e) {
      const error = e as any

      if (isThrownException(error)) {
        return this.retryOnException(error, retryLogic)
      }

      throw e
    }
  }

  private async fetchAccountAndBlockDetails({
    address,
    latestHeight,
    timeoutHeight,
    existingAccountDetails,
  }: {
    address: string
    latestHeight?: number | string
    timeoutHeight?: number | string
    existingAccountDetails?: AuthBaseAccount
  }) {
    const { endpoints, httpHeaders } = this
    const shouldFetchLatestHeight =
      latestHeight === undefined && timeoutHeight === undefined

    if (existingAccountDetails) {
      if (!shouldFetchLatestHeight) {
        return {
          latestHeight: latestHeight?.toString(),
          baseAccount: existingAccountDetails,
        }
      }

      const tendermintClient = new ChainGrpcTendermintApi(endpoints.grpc)

      if (httpHeaders) {
        tendermintClient.setMetadata(httpHeaders)
      }

      const latestBlock = await tendermintClient.fetchLatestBlock()

      return {
        baseAccount: existingAccountDetails,
        latestHeight: latestBlock!.header!.height.toString(),
      }
    }

    const chainClient = new ChainGrpcAuthApi(endpoints.grpc)

    if (httpHeaders) {
      chainClient.setMetadata(httpHeaders)
    }

    if (!shouldFetchLatestHeight) {
      const accountDetails = await chainClient.fetchAccount(address)

      return {
        latestHeight: latestHeight?.toString(),
        baseAccount: accountDetails.baseAccount,
      }
    }

    const tendermintClient = new ChainGrpcTendermintApi(endpoints.grpc)

    if (httpHeaders) {
      tendermintClient.setMetadata(httpHeaders)
    }

    const [accountDetails, latestBlock] = await Promise.all([
      chainClient.fetchAccount(address),
      tendermintClient.fetchLatestBlock(),
    ])

    return {
      baseAccount: accountDetails.baseAccount,
      latestHeight: latestBlock!.header!.height.toString(),
    }
  }

  private resolveOptionalTimeoutHeight({
    tx,
    latestHeight,
    txTimeoutInBlocks,
  }: {
    latestHeight?: number | string
    txTimeoutInBlocks: number
    tx: Pick<MsgBroadcasterTxOptions, 'timeoutHeight'>
  }) {
    if (tx.timeoutHeight !== undefined) {
      return toBigNumber(tx.timeoutHeight)
    }

    if (latestHeight === undefined) {
      return undefined
    }

    return toBigNumber(latestHeight).plus(txTimeoutInBlocks)
  }

  private resolveTimeoutHeight({
    tx,
    latestHeight,
    txTimeoutInBlocks,
  }: {
    latestHeight?: number | string
    txTimeoutInBlocks: number
    tx: Pick<MsgBroadcasterTxOptions, 'timeoutHeight'>
  }) {
    const timeoutHeight = this.resolveOptionalTimeoutHeight({
      tx,
      latestHeight,
      txTimeoutInBlocks,
    })

    if (!timeoutHeight) {
      throw new GeneralException(
        new Error('Please provide latestHeight or timeoutHeight'),
      )
    }

    return timeoutHeight
  }

  private resolveTimeoutInBlocks(override?: number): number {
    return typeof override === 'number' &&
      Number.isInteger(override) &&
      override > 0
      ? override
      : this.txTimeout
  }

  private resolveTxInclusionOptions(
    tx?: Pick<MsgBroadcasterTxOptions, 'txInclusion'>,
  ): TxClientInclusionOptions | undefined {
    const txInclusion = tx?.txInclusion || this.txInclusion

    if (!txInclusion) {
      return undefined
    }

    return {
      ...txInclusion,
      eventInclusion: {
        ...txInclusion.eventInclusion,
        rpcEndpoint:
          txInclusion.eventInclusion?.rpcEndpoint || this.endpoints.rpc,
      },
    }
  }

  private createTxGrpcApi(): TxGrpcApi {
    const client = new TxGrpcApi(this.endpoints.grpc)

    if (this.httpHeaders) {
      client.setMetadata(this.httpHeaders)
    }

    return client
  }

  private async waitForTxInclusion({
    tx,
    txHash,
    timeout,
  }: {
    txHash: string
    timeout: number
    tx?: Pick<MsgBroadcasterTxOptions, 'txInclusion'>
  }): Promise<TxResponse> {
    return observeTx(txHash, () =>
      this.createTxGrpcApi().waitForTxInclusion({
        txHash,
        timeout,
        options: this.resolveTxInclusionOptions(tx),
      }),
    )
  }

  private async prepareTxInclusionWaiter({
    tx,
    timeout,
    txRawOrSignResponse,
  }: {
    timeout: number
    tx?: Pick<MsgBroadcasterTxOptions, 'txInclusion'>
    txRawOrSignResponse: CosmosTxV1Beta1TxPb.TxRaw | DirectSignResponse
  }): Promise<TxInclusionWaiter> {
    const txRaw = createTxRawFromSigResponse(txRawOrSignResponse)
    const txHash = TxClient.hash(txRaw)

    return this.createTxGrpcApi().prepareTxInclusionWait({
      txHash,
      timeout,
      options: this.resolveTxInclusionOptions(tx),
    })
  }

  private async waitForPreparedTxInclusion({
    tx,
    timeout,
    responseTxHash,
    inclusionWaiter,
  }: {
    timeout: number
    responseTxHash: string
    tx: Pick<MsgBroadcasterTxOptions, 'txInclusion'>
    inclusionWaiter?: TxInclusionWaiter
  }): Promise<TxResponse> {
    if (!inclusionWaiter) {
      return this.waitForTxInclusion({
        tx,
        timeout,
        txHash: responseTxHash,
      })
    }

    const confirmedTx = await observeTx(responseTxHash, () =>
      inclusionWaiter.wait(responseTxHash),
    )

    if (!confirmedTx) {
      throw new TransactionException(
        new Error(`The transaction with ${responseTxHash} is not found`),
      )
    }

    return confirmedTx
  }
}
