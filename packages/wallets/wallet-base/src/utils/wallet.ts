import { isEip712V3Wallet } from '../runtime-light.js'
import type { EIP712WrapperVersion } from '@injectivelabs/ts-types'
import type { Wallet } from '../runtime-light.js'

export {
  isEvmWallet,
  isCosmosWallet,
  isEip712V3Wallet,
  isEvmBrowserWallet,
  isEip712V2OnlyWallet,
  isCosmosBrowserWallet,
  isCosmosAminoOnlyWallet,
} from '../runtime-light.js'

/** The wrapper to prepare a fee-delegated transaction with: an explicit choice wins over the wallet's capability */
export const resolveEip712Version = (
  wallet: Wallet,
  override?: EIP712WrapperVersion,
): EIP712WrapperVersion => override ?? (isEip712V3Wallet(wallet) ? 'v3' : 'v2')
