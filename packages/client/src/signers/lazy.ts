import * as v from 'valibot'
import { askSigner } from '../tx/signing.js'
import { assertAccount } from './assertAccount.js'
import { injectiveToEth } from '../encoding/address.js'
import { SignerType, Eip712Version } from '../types/index.js'
import { SignerError, validateInput } from '../errors/index.js'
import { createAddressSchema } from '../encoding/addressSchema.js'
import type { CosmosSigner } from '../tx/signing.js'
import type {
  Signer,
  DigestSigner,
  Eip712Signer,
  SignerAccount,
  InjectiveAddress,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

type LazyOptions<LazySigner extends Signer> = {
  readonly type: LazySigner['type']
  /** The `inj1` or `0x` address of the account that signs. */
  readonly address: string
  /**
   * Connects the wallet and returns its signer. It runs for each request to the
   * wallet, and its result is never kept, so make it cheap once connected.
   */
  readonly resolve: () => Promise<LazySigner>
}

export type LazyEip712SignerOptions = LazyOptions<Eip712Signer> & {
  /** Has to be the one of the resolved signer. Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
  /** Set it when the resolved signer has it: see `Eip712Signer`. */
  readonly signsForAnyChain?: boolean
}

export type LazyCosmosDirectSignerOptions = LazyOptions<CosmosDirectSigner>

export type LazyCosmosAminoSignerOptions = LazyOptions<CosmosAminoSigner>

export type LazyDigestSignerOptions = LazyOptions<DigestSigner>

export type LazySignerOptions =
  | LazyEip712SignerOptions
  | LazyCosmosDirectSignerOptions
  | LazyCosmosAminoSignerOptions
  | LazyDigestSignerOptions

const createOptionsSchema = () => {
  const entries = {
    address: createAddressSchema(),
    resolve: v.function('Expected a function that returns the signer'),
  }

  return v.variant('type', [
    v.object({ ...entries, type: v.literal(SignerType.cosmosDirect) }),
    v.object({ ...entries, type: v.literal(SignerType.cosmosAmino) }),
    v.object({ ...entries, type: v.literal(SignerType.digest) }),
    v.object({
      ...entries,
      type: v.literal(SignerType.eip712),
      signsForAnyChain: v.optional(v.boolean()),
      eip712Version: v.optional(
        v.picklist([Eip712Version.v1, Eip712Version.v2]),
      ),
    }),
  ])
}

const resolveSigner = async <LazySigner extends Signer>({
  type,
  resolve,
}: LazyOptions<LazySigner>): Promise<LazySigner> => {
  const signer = await resolve()

  if (signer?.type !== type) {
    throw new SignerError(
      `Expected \`resolve\` to return a signer of the type ${type}, not ` +
        `${signer?.type}`,
    )
  }

  return signer
}

const toEip712Signer = (
  options: LazyEip712SignerOptions,
  pinnedAddress: InjectiveAddress,
): Eip712Signer => {
  const { signsForAnyChain, eip712Version = Eip712Version.v2 } = options

  const ask = <T>(request: (signer: Eip712Signer) => Promise<T>): Promise<T> =>
    askSigner(async () => {
      const signer = await resolveSigner(options)
      const { eip712Version: resolvedVersion = Eip712Version.v2 } = signer

      if (resolvedVersion !== eip712Version) {
        throw new SignerError(
          `Expected \`resolve\` to return a signer for EIP-712 ` +
            `${eip712Version}, not ${resolvedVersion}`,
        )
      }

      assertAccount(pinnedAddress, await signer.getAddress())

      return request(signer)
    })

  return {
    eip712Version,
    type: 'eip712',
    getAddress: async () => injectiveToEth(pinnedAddress),
    getPubKey: () => ask(async (signer) => signer.getPubKey?.()),
    signTypedData: (payload) => ask((signer) => signer.signTypedData(payload)),
    signMessage: (message) =>
      ask((signer) => {
        if (!signer.signMessage) {
          throw new SignerError(
            'The wallet can not sign messages: its signer has no `signMessage`',
          )
        }

        return signer.signMessage(message)
      }),
    ...(signsForAnyChain
      ? { signsForAnyChain }
      : { getChainId: () => ask(async (signer) => signer.getChainId?.()) }),
  }
}

type AskCosmosSigner<LazySigner extends CosmosSigner> = <T>(
  request: (signer: LazySigner, account: SignerAccount) => T | Promise<T>,
) => Promise<T>

const createCosmosBase = <LazySigner extends CosmosSigner>(
  options: LazyOptions<LazySigner>,
  pinnedAddress: InjectiveAddress,
) => {
  const ask: AskCosmosSigner<LazySigner> = (request) =>
    askSigner(async () => {
      const signer = await resolveSigner(options)
      const account = await signer.getAccount()

      assertAccount(pinnedAddress, account.address)

      return request(signer, account)
    })

  return {
    ask,
    methods: {
      getAddress: async () => pinnedAddress,
      getAccount: () => ask((_signer, account) => account),
    },
  }
}

const forwardSignArbitrary =
  (
    ask: AskCosmosSigner<CosmosDirectSigner | CosmosAminoSigner>,
  ): NonNullable<CosmosDirectSigner['signArbitrary']> =>
  (chainId, address, data) =>
    ask((signer) => {
      if (!signer.signArbitrary) {
        throw new SignerError(
          'The wallet can not sign messages: its signer has no `signArbitrary`',
        )
      }

      return signer.signArbitrary(chainId, address, data)
    })

const toDirectSigner = (
  options: LazyCosmosDirectSignerOptions,
  pinnedAddress: InjectiveAddress,
): CosmosDirectSigner => {
  const { ask, methods } = createCosmosBase(options, pinnedAddress)

  return {
    ...methods,
    type: 'cosmos-direct',
    signArbitrary: forwardSignArbitrary(ask),
    signDirect: (address, signDoc) =>
      ask((signer) => signer.signDirect(address, signDoc)),
  }
}

const toAminoSigner = (
  options: LazyCosmosAminoSignerOptions,
  pinnedAddress: InjectiveAddress,
): CosmosAminoSigner => {
  const { ask, methods } = createCosmosBase(options, pinnedAddress)

  return {
    ...methods,
    type: 'cosmos-amino',
    signArbitrary: forwardSignArbitrary(ask),
    signAmino: (address, signDoc) =>
      ask((signer) => signer.signAmino(address, signDoc)),
  }
}

const toDigestSigner = (
  options: LazyDigestSignerOptions,
  pinnedAddress: InjectiveAddress,
): DigestSigner => {
  const { ask, methods } = createCosmosBase(options, pinnedAddress)

  return {
    ...methods,
    type: 'digest',
    signDigest: (digest) => ask((signer) => signer.signDigest(digest)),
  }
}

/**
 * Creates a signer for an account that is already known, such as the one of the
 * last visit, whose wallet is only connected once something needs it. Its address
 * is `address`, so that a session of `autosign` works without the wallet.
 *
 * Each request to the wallet calls `resolve`, also after one that failed. What it
 * returns has to be of the same `type`, EIP-712 version and account, which is
 * checked before anything is signed. Another account is an `AccountMismatchError`,
 * and anything else a `SignerError`. A failure of `resolve` is one too, or a
 * `UserRejectedError` when the user declined.
 *
 * @throws `ValidationError` when the options are invalid.
 *
 * @example
 * ```ts
 * const signer = createLazySigner({
 *   type: 'eip712',
 *   address: '0x...',
 *   resolve: async () => fromViem(await getWalletClient(config)),
 * })
 * ```
 */
export function createLazySigner(options: LazyEip712SignerOptions): Eip712Signer
export function createLazySigner(
  options: LazyCosmosDirectSignerOptions,
): CosmosDirectSigner
export function createLazySigner(
  options: LazyCosmosAminoSignerOptions,
): CosmosAminoSigner
export function createLazySigner(options: LazyDigestSignerOptions): DigestSigner
export function createLazySigner(options: LazySignerOptions): Signer
export function createLazySigner(options: LazySignerOptions): Signer {
  const { address } = validateInput(createOptionsSchema(), options)

  switch (options.type) {
    case 'eip712':
      return toEip712Signer(options, address)
    case 'cosmos-direct':
      return toDirectSigner(options, address)
    case 'cosmos-amino':
      return toAminoSigner(options, address)
    case 'digest':
      return toDigestSigner(options, address)
  }
}
