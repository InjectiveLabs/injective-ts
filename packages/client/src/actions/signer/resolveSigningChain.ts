import { invalid } from '../../errors/index.js'
import { resolveSigner } from './resolveSigner.js'
import { resolveAccount } from '../../tx/signing.js'
import { SignWith, CLIENT_INTERNAL } from '../../types/index.js'
import type { SignOptions } from './options.js'
import type { SigningClientContext } from '../../types/index.js'

/**
 * The EVM chain that typed data has to be for. Wallets only sign for the chain
 * that they are connected to, and other keys sign for the network's.
 */
export const resolveSigningChain = async (
  context: SigningClientContext,
  options: SignOptions,
): Promise<number> => {
  const { network } = context[CLIENT_INTERNAL]
  const signer = await resolveSigner(context, options)

  if (signer.type === 'cosmos-direct' || signer.type === 'cosmos-amino') {
    throw invalid('signer', 'A Cosmos signer can not sign typed data')
  }

  if (options.signWith === SignWith.session || signer.type === 'digest') {
    return network.evmChainId
  }

  const account = await resolveAccount(signer, network, options.signal)

  return account.type === 'eip712'
    ? account.typedDataChainId
    : network.evmChainId
}
