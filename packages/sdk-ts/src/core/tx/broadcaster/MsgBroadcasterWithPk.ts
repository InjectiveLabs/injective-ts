import { GeneralException } from '@injectivelabs/exceptions'
import {
  Network,
  getNetworkInfo,
  getNetworkEndpoints,
} from '@injectivelabs/networks'
import {
  getStdFee,
  toBigNumber,
  getDefaultStdFee,
  DEFAULT_BLOCK_TIMEOUT_HEIGHT,
  DEFAULT_BLOCK_TIME_IN_SECONDS,
} from '@injectivelabs/utils'
import { createTransaction } from '../tx.js'
import { TxGrpcApi } from '../api/TxGrpcApi.js'
import { ofacList } from '../../../utils/ofac.js'
import { PrivateKey } from '../../accounts/index.js'
import { uint8ArrayToHex } from '../../../utils/encoding.js'
import { IndexerGrpcWeb3GwApi } from '../../../client/index.js'
import { getGasOptionsBasedOnMessage } from '../../../utils/msgs.js'
import {
  ChainGrpcAuthApi,
  ChainGrpcTendermintApi,
} from '../../../client/chain/grpc/index.js'
import {
  ChainRestAuthApi,
  ChainRestTendermintApi,
} from '../../../client/chain/rest/index.js'
import type { NetworkEndpoints } from '@injectivelabs/networks'
import type { ChainId, EvmChainId } from '@injectivelabs/ts-types'
import type * as CosmosTxV1Beta1TxPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import type { Msgs } from '../../modules/msgs.js'
import type { AccountDetails } from '../../../types/auth.js'
import type { CreateTransactionArgs } from '../types/index.js'

export interface MsgBroadcasterTxOptions {
  msgs: Msgs | Msgs[]
  memo?: string
  gas?: {
    gasPrice?: string
    gas?: number /** gas limit */
    feePayer?: string
    granter?: string
  }
}

export interface MsgBroadcasterWithPkOptions {
  network?: Network

  /**
   * Only used if we want to override the default
   * endpoints taken from the network param
   */
  endpoints?: Pick<
    NetworkEndpoints,
    'rest' | 'grpc' | 'indexer' | 'broadcastGrpc'
  >
  privateKey: string | PrivateKey /* hex or PrivateKey class */
  evmChainId?: EvmChainId
  chainId?: ChainId
  simulateTx?: boolean
  loggingEnabled?: boolean
  useRest?: boolean
  txTimeout?: number // blocks to wait for tx to be included in a block
  gasBufferCoefficient?: number
  txTimeoutOnFeeDelegation?: boolean
  /** Uses unbuffered presets, without wallet-core's Cosmos wallet buffer. */
  useFixedGas?: boolean
}

export type MsgBroadcasterPreparedTx = {
  txRaw: CosmosTxV1Beta1TxPb.TxRaw
  accountDetails: AccountDetails
}

/**
 * This class is used to broadcast transactions
 * using a privateKey as a signer
 * for the transactions and broadcasting
 * the transactions directly to the node
 *
 * Mainly used for working in a Node Environment
 */
export class MsgBroadcasterWithPk {
  public endpoints: NetworkEndpoints

  public chainId: ChainId

  public evmChainId?: EvmChainId

  public privateKey: PrivateKey

  public simulateTx: boolean = false

  public txTimeoutOnFeeDelegation: boolean = false

  public useRest: boolean = false

  public gasBufferCoefficient: number = 1.1

  public txTimeout = DEFAULT_BLOCK_TIMEOUT_HEIGHT

  public useFixedGas: boolean = false

  constructor(options: MsgBroadcasterWithPkOptions) {
    const network = options.network || Network.MainnetSentry
    const networkInfo = getNetworkInfo(network)
    const endpoints = getNetworkEndpoints(network)

    this.useRest = options.useRest || false
    this.gasBufferCoefficient = options.gasBufferCoefficient || 1.1
    this.simulateTx = options.simulateTx || false
    this.chainId = options.chainId || networkInfo.chainId
    this.txTimeout = options.txTimeout || DEFAULT_BLOCK_TIMEOUT_HEIGHT
    this.evmChainId = options.evmChainId || networkInfo.evmChainId
    this.endpoints = { ...endpoints, ...(options.endpoints || {}) }
    this.privateKey =
      options.privateKey instanceof PrivateKey
        ? options.privateKey
        : PrivateKey.fromHex(options.privateKey)
    this.txTimeoutOnFeeDelegation =
      options.txTimeoutOnFeeDelegation || this.txTimeoutOnFeeDelegation
    this.useFixedGas = options.useFixedGas || false
  }

  /**
   * Broadcasting the transaction using the client
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async broadcast(
    transaction: MsgBroadcasterTxOptions,
    accountDetails?: AccountDetails,
  ) {
    const { txRaw } = await this.prepareTxForBroadcast(
      transaction,
      accountDetails,
    )

    return await this.broadcastTxRaw(txRaw)
  }

  /**
   * Broadcasting the transaction with fee delegation services
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async broadcastWithFeeDelegation(transaction: MsgBroadcasterTxOptions) {
    const {
      endpoints,
      txTimeout,
      privateKey,
      evmChainId,
      txTimeoutOnFeeDelegation,
    } = this

    const ethereumWallet = this.privateKey.toHex()

    this.assertNotSanctioned()

    const msgs = Array.isArray(transaction.msgs)
      ? transaction.msgs
      : [transaction.msgs]

    const tx = {
      ...transaction,
      msgs: msgs,
      ethereumAddress: ethereumWallet,
    } as MsgBroadcasterTxOptions & { ethereumAddress: string }

    const web3Msgs = msgs.map((msg) => msg.toWeb3())

    if (!evmChainId) {
      throw new GeneralException(new Error('Please provide ethereumChainId'))
    }

    let timeoutHeight = undefined

    if (txTimeoutOnFeeDelegation) {
      const latestBlock = await new ChainGrpcTendermintApi(
        endpoints.grpc,
      ).fetchLatestBlock()
      const latestHeight = latestBlock!.header!.height

      timeoutHeight = toBigNumber(latestHeight.toString())
        .plus(txTimeout)
        .toNumber()
    }

    const transactionApi = new IndexerGrpcWeb3GwApi(
      endpoints.web3gw || endpoints.indexer,
    )
    const { gasLimit, estimateGas } = getGasOptionsBasedOnMessage({
      msgs,
      gas: this.useFixedGas ? tx.gas?.gas : undefined,
      simulateTx: this.simulateTx,
      useFixedGas: this.useFixedGas,
    })
    const txResponse = await transactionApi.prepareTxRequest({
      memo: tx.memo,
      message: web3Msgs,
      address: tx.ethereumAddress,
      chainId: evmChainId,
      gasLimit,
      estimateGas,
      timeoutHeight,
    })

    const signature = await privateKey.signTypedData(
      JSON.parse(txResponse.data),
    )

    const response = await transactionApi.broadcastTxRequest({
      txResponse,
      message: web3Msgs,
      chainId: evmChainId,
      signature: `0x${uint8ArrayToHex(signature)}`,
    })

    const timeoutInMs = toBigNumber(txTimeout)
      .times(DEFAULT_BLOCK_TIME_IN_SECONDS)
      .times(1000)
      .toNumber()

    return await new TxGrpcApi(endpoints.grpc).fetchTxPoll({
      txHash: response.txHash,
      timeout: timeoutInMs,
    })
  }

  /**
   * Broadcasting the transaction using the client
   *
   * @param tx
   * @returns {string} transaction hash
   */
  async simulate(
    transaction: MsgBroadcasterTxOptions,
    accountDetails?: AccountDetails,
  ) {
    const { privateKey, endpoints, chainId } = this

    this.assertNotSanctioned()

    const tx = {
      ...transaction,
      msgs: Array.isArray(transaction.msgs)
        ? transaction.msgs
        : [transaction.msgs],
    } as MsgBroadcasterTxOptions

    /** Account Details * */
    const publicKey = privateKey.toPublicKey()
    const actualAccountDetails = await this.getAccountDetails(accountDetails)

    /** Block Details */
    const timeoutHeight = await this.getTimeoutHeight()
    /** Prepare the Transaction * */
    const { txRaw } = createTransaction({
      memo: tx.memo || '',
      fee: getDefaultStdFee(),
      message: tx.msgs as Msgs[],
      timeoutHeight: timeoutHeight.toNumber(),
      pubKey: publicKey.toBase64(),
      sequence: actualAccountDetails.sequence,
      accountNumber: actualAccountDetails.accountNumber,
      chainId: chainId,
    })

    /** Append Blank Signatures */
    txRaw.signatures = [new Uint8Array(0)]

    /** Simulate transaction */
    const simulationResponse = await new TxGrpcApi(endpoints.grpc).simulate(
      txRaw,
    )

    return simulationResponse
  }

  /**
   * In case we don't want to simulate the transaction
   * we get the gas limit based on the message type.
   *
   * If we want to simulate the transaction we set the
   * gas limit based on the simulation and add a small multiplier
   * to be safe (factor of 1.1 (or user specified))
   */
  private async getTxWithStdFee(
    args: CreateTransactionArgs,
    estimateGas = this.simulateTx,
  ) {
    const { gasBufferCoefficient } = this

    if (!estimateGas) {
      return createTransaction(args)
    }

    const result = await this.simulateTxRaw(args)

    if (!result.gasInfo?.gasUsed) {
      return createTransaction(args)
    }

    const stdGasFee = getStdFee({
      ...args.fee,
      gas: toBigNumber(result.gasInfo.gasUsed)
        .times(gasBufferCoefficient)
        .toFixed(),
    })

    return createTransaction({ ...args, fee: stdGasFee })
  }

  /**
   * Create TxRaw and simulate it
   */
  private async simulateTxRaw(args: CreateTransactionArgs) {
    const { endpoints } = this
    const { txRaw } = createTransaction(args)

    txRaw.signatures = [new Uint8Array(0)]

    const simulationResponse = await new TxGrpcApi(endpoints.grpc).simulate(
      txRaw,
    )

    return simulationResponse
  }

  /**
   * Builds and signs the transaction without submitting it.
   *
   * Runs the OFAC check first. May make read-only network calls (account
   * details, latest block and, when estimating gas, a simulation).
   * Nothing is submitted to the node.
   *
   * @returns the signed `TxRaw` and the account details used to build it
   */
  public async prepareTxForBroadcast(
    transaction: MsgBroadcasterTxOptions,
    accountDetails?: AccountDetails,
  ): Promise<MsgBroadcasterPreparedTx> {
    this.assertNotSanctioned()

    const { chainId, privateKey } = this
    const msgs = Array.isArray(transaction.msgs)
      ? transaction.msgs
      : [transaction.msgs]

    const tx = {
      ...transaction,
      msgs: msgs,
    } as MsgBroadcasterTxOptions

    /** Account Details * */
    const publicKey = privateKey.toPublicKey()
    const actualAccountDetails = await this.getAccountDetails(accountDetails)

    /** Block Details */
    const timeoutHeight = await this.getTimeoutHeight()

    const { gas, estimateGas } = getGasOptionsBasedOnMessage({
      msgs,
      gas: transaction.gas?.gas,
      simulateTx: this.simulateTx,
      useFixedGas: this.useFixedGas,
    })

    /** Prepare the Transaction * */
    const { signBytes, txRaw } = await this.getTxWithStdFee(
      {
        memo: tx.memo || '',
        message: msgs,
        fee: getStdFee({ ...tx.gas, gas }),
        timeoutHeight: timeoutHeight.toNumber(),
        pubKey: publicKey.toBase64(),
        sequence: actualAccountDetails.sequence,
        accountNumber: actualAccountDetails.accountNumber,
        chainId: chainId,
      },
      estimateGas,
    )

    /** Sign transaction */
    const signature = await privateKey.sign(signBytes)

    /** Append Signatures */
    txRaw.signatures = [signature]

    return { txRaw, accountDetails: actualAccountDetails }
  }

  private assertNotSanctioned() {
    const address = this.privateKey.toHex().toLowerCase()

    if (ofacList.some((entry) => entry.toLowerCase() === address)) {
      throw new GeneralException(
        new Error('You cannot execute this transaction'),
      )
    }
  }

  private async getAccountDetails(
    accountDetails?: AccountDetails,
  ): Promise<AccountDetails> {
    const { useRest } = this

    if (accountDetails) {
      return accountDetails
    }

    if (useRest) {
      const { privateKey, endpoints } = this
      const accountDetailsResponse = await new ChainRestAuthApi(
        endpoints.grpc,
      ).fetchAccount(privateKey.toBech32())
      const baseAccount = accountDetailsResponse.account.base_account

      return {
        accountNumber: parseInt(baseAccount.account_number),
        sequence: parseInt(baseAccount.sequence),
        address: baseAccount.address,
        pubKey: baseAccount.pub_key
          ? {
              key: baseAccount.pub_key.key,
              type: baseAccount.pub_key['@type'],
            }
          : {
              key: '',
              type: '',
            },
      }
    }

    const { privateKey, endpoints } = this
    const accountDetailsResponse = await new ChainGrpcAuthApi(
      endpoints.grpc,
    ).fetchAccount(privateKey.toBech32())
    const baseAccount = accountDetailsResponse.baseAccount

    return {
      accountNumber: baseAccount.accountNumber,
      sequence: baseAccount.sequence,
      address: baseAccount.address,
      pubKey: baseAccount.pubKey
        ? {
            key: baseAccount.pubKey.key,
            type: baseAccount.pubKey.typeUrl,
          }
        : {
            key: '',
            type: '',
          },
    }
  }

  private async getTimeoutHeight() {
    const { useRest, endpoints, txTimeout } = this

    if (useRest) {
      const latestBlock = await new ChainRestTendermintApi(
        endpoints.grpc,
      ).fetchLatestBlock()
      const latestHeight = latestBlock!.header!.height

      return toBigNumber(latestHeight).plus(txTimeout)
    }

    const latestBlock = await new ChainGrpcTendermintApi(
      endpoints.grpc,
    ).fetchLatestBlock()
    const latestHeight = latestBlock!.header!.height

    return toBigNumber(latestHeight.toString()).plus(txTimeout)
  }

  /**
   * Submits a signed `TxRaw` and waits for its inclusion. This is the only
   * step that submits to the node.
   *
   * Runs the OFAC check on this broadcaster's key, not on the signer of
   * `txRaw`. The outcome is unknown when this rejects: treat any rejection
   * as possibly submitted (some failures, e.g. in the inclusion-wait setup of
   * `TxGrpcApi.broadcast`, happen before submission).
   *
   * A non-zero node response `code` is thrown by `TxGrpcApi.broadcast` as a
   * `TransactionException`. The `GeneralException` thrown here is only a
   * fallback if a response with a non-zero `code` still gets through.
   */
  public async broadcastTxRaw(txRaw: CosmosTxV1Beta1TxPb.TxRaw) {
    this.assertNotSanctioned()

    const { endpoints, txTimeout } = this
    const txResponse = await new TxGrpcApi(endpoints.grpc).broadcast(txRaw, {
      broadcastEndpoint: endpoints.broadcastGrpc,
      txTimeout,
    })

    if (txResponse.code !== 0) {
      throw new GeneralException(
        new Error(
          `Transaction failed to be broadcasted - ${txResponse.rawLog} - ${txResponse.txHash}`,
        ),
      )
    }

    return txResponse
  }
}
