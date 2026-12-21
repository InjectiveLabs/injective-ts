import type { Msgs } from '@injectivelabs/sdk-ts/core/modules'
import type { Network, NetworkEndpoints } from '@injectivelabs/networks'
import type { AuthBaseAccount } from '@injectivelabs/sdk-ts/client/chain'
import type { TxClientInclusionOptions } from '@injectivelabs/sdk-ts/core/tx'
import type {
  ChainId,
  EvmChainId,
  EIP712WrapperVersion,
} from '@injectivelabs/ts-types'
import type BaseWalletStrategy from '../strategy/BaseWalletStrategy.js'

export interface MsgBroadcasterTxOptions {
  memo?: string
  msgs: Msgs | Msgs[]
  ethereumAddress?: string
  injectiveAddress?: string
  accountDetails?: AuthBaseAccount
  latestHeight?: number | string
  timeoutHeight?: number | string
  txTimeoutInBlocks?: number // blocks to wait for tx to be included in a block
  txInclusion?: TxClientInclusionOptions
  gas?: {
    gasPrice?: string
    gas?: number /** gas limit */
    feePayer?: string
    granter?: string
  }
  /**
   * Called with the tx hash once the node accepts the tx into its mempool
   * (CheckTx passed), before inclusion is awaited. Errors it throws are
   * ignored, so they can't fail a tx that is already broadcast.
   */
  onBroadcast?: (txHash: string) => void
  /**
   * Fee delegation through the Web3Gateway (EIP-712 wallets): skip the
   * gateway's gas simulation and use the resolved gas limit (`gas.gas`, the
   * fixed gas preset or the default for the messages). Fee delegation is
   * required: the gateway rejects a gas limit above its fee payer's maximum
   * instead of preparing a tx the signer pays for. A tx with too little gas
   * fails on chain.
   */
  skipGatewaySimulation?: boolean
}

export interface MsgBroadcasterTxOptionsWithAddresses extends MsgBroadcasterTxOptions {
  ethereumAddress: string
  injectiveAddress: string
}

export interface MsgBroadcasterOptions {
  network: Network
  chainId?: ChainId
  txTimeout?: number // blocks to wait for tx to be included in a block
  simulateTx?: boolean
  evmChainId?: EvmChainId
  feePayerPubKey?: string
  endpoints?: NetworkEndpoints
  txInclusion?: TxClientInclusionOptions
  walletStrategy: BaseWalletStrategy
  useDynamicBaseFee?: boolean
  /** Buffers automatic message presets by 1.2 for Cosmos wallet strategies. */
  useFixedGas?: boolean
  txTimeoutOnFeeDelegation?: boolean
  eip712Version?: EIP712WrapperVersion
  gasBufferCoefficient?: number
  httpHeaders?: Record<string, string>
}
