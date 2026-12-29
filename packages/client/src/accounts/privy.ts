import { toSignerError } from './errors.js'
import { checkSignature } from './signature.js'
import { UserRejectedError } from '../errors/index.js'
import { parseAddress, createAccount } from './createAccount.js'
import type { Hex, LocalAccount } from 'viem'
import type { StoredAccount, Eip1193Provider } from './types.js'

/**
 * Makes a viem account of an embedded wallet of Privy. `getProvider` is called
 * for every signature, and is where the app checks that the user is signed in.
 * Transactions are signed as a hash, for any chain.
 *
 * Its methods throw a `UserRejectedError` when the user declines, an
 * `AccountMismatchError` when another wallet signed, and a `SignerError` when it
 * fails for any other reason.
 *
 * @example
 * ```ts
 * const account = privyToAccount({ address: wallet.address }, () =>
 *   wallet.getEthereumProvider(),
 * )
 * const client = createClient({ signer: fromViem(account) })
 * ```
 *
 * @throws `ValidationError` when the stored account is invalid.
 */
export const privyToAccount = (
  account: StoredAccount,
  getProvider: () => Promise<Eip1193Provider>,
): LocalAccount => {
  const address = parseAddress(account.address)
  const signHash = async (hash: Hex): Promise<string> => {
    const provider = await getProvider()

    return provider.request({ method: 'secp256k1_sign', params: [hash] })
  }

  return createAccount(account, {
    signHash,
    signTransaction: ({ digest }) => signHash(digest),
    signMessage: async (message) => {
      const provider = await getProvider()

      return provider.request({
        method: 'personal_sign',
        params: [message, address],
      })
    },
    signTypedData: async ({ data, digest }) => {
      const provider = await getProvider()

      try {
        const signature = await provider.request({
          method: 'eth_signTypedData_v4',
          params: [address, JSON.stringify(data)],
        })

        return checkSignature(address, digest, signature)
      } catch (error) {
        const signerError = toSignerError(error)

        if (signerError instanceof UserRejectedError) {
          throw signerError
        }

        // Privy may refuse the domain of Injective, or read it as another one.
        return provider.request({ method: 'secp256k1_sign', params: [digest] })
      }
    },
  })
}
