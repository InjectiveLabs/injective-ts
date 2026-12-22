import { HDKey } from '@scure/bip32'
import { secp256k1 } from '@noble/curves/secp256k1'
import { wordlist } from '@scure/bip39/wordlists/english'
import { GeneralException } from '@injectivelabs/exceptions'
import { ChainId, EvmChainId } from '@injectivelabs/ts-types'
import { toBytes, keccak256, getAddress, hashTypedData } from 'viem'
import {
  generateMnemonic,
  validateMnemonic,
  mnemonicToSeedSync,
} from '@scure/bip39'
import * as InjectiveTypesV1Beta1TxExtPb from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/tx_ext_pb'
import { Address } from './Address.js'
import { PublicKey } from './PublicKey.js'
import { getTransactionPartsFromTxRaw } from '../tx/utils/tx.js'
import { MsgDecoder, getEip712TypedData } from '../tx/eip712/index.js'
import {
  hexToUint8Array,
  uint8ArrayToHex,
  base64ToUint8Array,
} from '../../utils/encoding.js'
import {
  publicKeyToAddress,
  DEFAULT_DERIVATION_PATH,
  TypedDataUtilsSanitizeData,
  recoverTypedSignaturePubKey,
} from '../../utils/index.js'
import type { Hash, TypedDataDefinition } from 'viem'
import type * as CosmosTxV1Beta1TxPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'

const invalidArgument = (message: string, argument: string) =>
  Object.assign(new TypeError(message), {
    code: 'INVALID_ARGUMENT',
    argument,
    value: '[REDACTED]',
  })

const HARDENED_BIT = 0x80000000

// Same input rules as ethers' getBytes: a same-realm Uint8Array, or 0x-prefixed hex.
const digestBytes = (value: Uint8Array | string): Uint8Array => {
  if (value instanceof Uint8Array) {
    return value
  }

  if (typeof value !== 'string') {
    throw invalidArgument('invalid BytesLike value', 'value')
  }

  if (!/^0x(?:[0-9a-f]{2})*$/i.test(value)) {
    throw invalidArgument('invalid BytesLike value', 'value')
  }

  return hexToUint8Array(value)
}

const privateKeyBytes = (key: string): Uint8Array => {
  if (typeof key !== 'string') {
    throw invalidArgument('invalid private key', 'privateKey')
  }

  const hex = key.startsWith('0x') ? key : `0x${key}`

  if (!/^0x(?:[0-9a-f]{2})*$/i.test(hex)) {
    throw invalidArgument('invalid BytesLike value', 'value')
  }

  if (hex.length !== 66) {
    throw invalidArgument('invalid private key', 'privateKey')
  }

  return hexToUint8Array(hex)
}

const privateKeyFromMnemonic = (words: string, path: string): Uint8Array => {
  const list = words.toLowerCase().split(/\s+/g)

  if (list.length % 3 !== 0 || list.length < 12 || list.length > 24) {
    throw invalidArgument('invalid mnemonic length', 'mnemonic')
  }

  list.forEach((word, index) => {
    if (!wordlist.includes(word.normalize('NFKD'))) {
      throw invalidArgument(
        `invalid mnemonic word at index ${index}`,
        'mnemonic',
      )
    }
  })

  const phrase = list.map((word) => word.normalize('NFKD')).join(' ')

  if (!validateMnemonic(phrase, wordlist)) {
    throw invalidArgument('invalid mnemonic checksum', 'mnemonic')
  }

  const components = path.split('/')

  if (components[0] === 'm') {
    components.shift()
  }

  const node = components.reduce(
    (parent, component, index) => {
      const match = component.match(/^([0-9]+)('?)$/)

      if (!match) {
        throw invalidArgument('invalid path component', `path[${index}]`)
      }

      const childIndex = Number.parseInt(match[1])

      if (childIndex >= HARDENED_BIT) {
        throw invalidArgument('invalid path index', `path[${index}]`)
      }

      return parent.deriveChild(
        match[2] ? HARDENED_BIT + childIndex : childIndex,
      )
    },
    HDKey.fromMasterSeed(mnemonicToSeedSync(phrase)),
  )

  return node.privateKey as Uint8Array
}

// The key lives in this WeakMap, never on the instance, so JSON.stringify and util.inspect can't
// show it. The instance holds only a frozen handle (non-enumerable `wallet`, the field name the
// ethers version had). Not a `#key` field: private fields throw when a method runs through a
// Proxy (e.g. Vue reactive state); reading `wallet` works through one, and Vue leaves a frozen
// object unwrapped, so the handle still finds the key.
const accounts = new WeakMap<object, { key: Uint8Array; address: string }>()

const accountOf = (privateKey: PrivateKey) =>
  accounts.get(privateKey['wallet']) as { key: Uint8Array; address: string }

const keyOf = (privateKey: PrivateKey): Uint8Array => accountOf(privateKey).key

/**
 * A secp256k1 private key (Ethereum-style): signs, and derives the public key and addresses.
 *
 * @category Crypto Utility Classes
 */
export class PrivateKey {
  declare private readonly wallet: object

  private constructor(privateKey: Uint8Array) {
    // noble's own error for 0 or >= n prints the rejected value; ethers' message (kept) doesn't.
    if (!secp256k1.utils.isValidPrivateKey(privateKey)) {
      throw new Error('Expected valid bigint: 0 < bigint < curve.n')
    }

    const publicKey = secp256k1.getPublicKey(privateKey, false).slice(1)
    const handle = Object.freeze({})

    accounts.set(handle, {
      key: privateKey,
      address: getAddress(
        `0x${uint8ArrayToHex(publicKeyToAddress(publicKey))}`,
      ),
    })
    Object.defineProperty(this, 'wallet', { value: handle })
  }

  /**
   * Generate new private key with random mnemonic phrase
   * @returns { privateKey: PrivateKey, mnemonic: string }
   */
  static generate(): { privateKey: PrivateKey; mnemonic: string } {
    const mnemonic = generateMnemonic(wordlist)
    const privateKey = PrivateKey.fromMnemonic(mnemonic)

    return {
      privateKey,
      mnemonic,
    }
  }

  /**
   * Create a PrivateKey instance from a given mnemonic phrase and a HD derivation path.
   * If path is not given, default to Band's HD prefix 494 and all other indexes being zeroes.
   * @param {string} words the mnemonic phrase
   * @param {string|undefined} path the HD path that follows the BIP32 standard (optional)
   * @returns {PrivateKey} Initialized PrivateKey object
   */
  static fromMnemonic(
    words: string,
    path: string = DEFAULT_DERIVATION_PATH,
  ): PrivateKey {
    return new PrivateKey(
      privateKeyFromMnemonic(words, path ?? DEFAULT_DERIVATION_PATH),
    )
  }

  /**
   * Create a PrivateKey instance from a given private key and a HD derivation path.
   * If path is not given, default to Band's HD prefix 494 and all other indexes being zeroes.
   * @param {string} privateKey  the private key
   * @returns {PrivateKey} Initialized PrivateKey object
   *
   * @deprecated - use fromHex instead
   */
  static fromPrivateKey(privateKey: string): PrivateKey {
    return new PrivateKey(privateKeyBytes(privateKey))
  }

  /**
   * Create a PrivateKey instance from a given private key and a HD derivation path.
   * If path is not given, default to Band's HD prefix 494 and all other indexes being zeroes.
   * @param {string} privateKey  the private key
   * @returns {PrivateKey} Initialized PrivateKey object
   */
  static fromHex(privateKey: string | Uint8Array): PrivateKey {
    const isString = typeof privateKey === 'string'
    const privateKeyHex =
      isString && privateKey.startsWith('0x') ? privateKey.slice(2) : privateKey
    const privateKeyBuff = isString
      ? hexToUint8Array(privateKeyHex.toString())
      : privateKey

    return new PrivateKey(privateKeyBytes(uint8ArrayToHex(privateKeyBuff)))
  }

  /**
   * Return the private key in hex
   * @returns {string}
   **/
  toPrivateKeyHex(): string {
    return `0x${uint8ArrayToHex(keyOf(this))}`
  }

  /**
   * Return the PublicKey associated with this private key.
   * @returns {PublicKey} a Public key that can be used to verify the signatures made with this PrivateKey
   **/
  toPublicKey(): PublicKey {
    return PublicKey.fromPrivateKeyHex(keyOf(this))
  }

  /**
   * Return the hex address associated with this private key.
   * @returns {string}
   */
  toHex(): string {
    return accountOf(this).address
  }

  /**
   * Return the Address associated with this private key.
   * @returns {Address}
   **/
  toAddress(): Address {
    return Address.fromHex(this.toHex())
  }

  /**
   * Return the Bech32 address associated with this private key.
   * @returns {string}
   **/
  toBech32(): string {
    return Address.fromHex(this.toHex()).toBech32()
  }

  /**
   * Hash the message with keccak256 and sign it (deterministic ECDSA, RFC 6979, low-s).
   * @param {Uint8Array} messageBytes: the message that will be hashed and signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  sign(messageBytes: Uint8Array): Uint8Array {
    const msgHash = keccak256(messageBytes)

    return secp256k1.sign(toBytes(msgHash), keyOf(this)).toCompactRawBytes()
  }

  /**
   * Same as `sign`.
   * @param {Uint8Array} messageBytes: the message that will be hashed and signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  signEcda(messageBytes: Uint8Array): Uint8Array {
    return this.sign(messageBytes)
  }

  /**
   * Sign a 32-byte digest (or a 0x-prefixed hex digest). Throws on any other length.
   * @param {Uint8Array} messageHashedBytes: the digest that will be signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  signHashed(messageHashedBytes: Uint8Array): Uint8Array {
    const digest = digestBytes(messageHashedBytes as Uint8Array | string)

    if (digest.length !== 32) {
      throw invalidArgument('invalid digest length', 'digest')
    }

    return secp256k1.sign(digest, keyOf(this)).toCompactRawBytes()
  }

  /**
   * Sign an already hashed message (deterministic ECDSA). Unlike `signHashed`, it does not check
   * the length.
   * @param {Uint8Array} messageHashedBytes: the hash that will be signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  signHashedEcda(messageHashedBytes: Uint8Array): Uint8Array {
    // @noble/curves: sign() returns Signature object
    const signature = secp256k1.sign(messageHashedBytes, keyOf(this))

    return signature.toCompactRawBytes()
  }

  /**
   * Hash EIP-712 typed data and sign it. The result is r, s and the recovery byte (27 or 28).
   * @param {TypedDataDefinition | any} eip712Data: the typed data that will be hashed and signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  async signTypedData(
    eip712Data: TypedDataDefinition | any,
  ): Promise<Uint8Array> {
    // Use viem's hashTypedData but with sanitized data to match @metamask/eth-sig-util behavior
    const sanitizedData = TypedDataUtilsSanitizeData(eip712Data)
    const msgHashBytes = hashTypedData(sanitizedData)

    // @noble/curves: sign() returns Signature object with recovery property
    const sig = secp256k1.sign(toBytes(msgHashBytes), keyOf(this))

    // Append recovery ID to match @metamask/eth-sig-util format
    const signature = sig.toCompactRawBytes()
    const signatureWithRecovery = new Uint8Array(signature.length + 1)
    signatureWithRecovery.set(signature)
    signatureWithRecovery[signature.length] = sig.recovery + 27 // EIP155 recovery ID format

    return signatureWithRecovery
  }

  /**
   * Same as `signHashedEcda`: signs an already hashed EIP-712 digest.
   * @param {Uint8Array} eip712Data: the EIP-712 digest that will be signed
   * @returns {Uint8Array} a signature of this private key over the given message
   */
  signHashedTypedData(eip712Data: Uint8Array): Uint8Array {
    return this.signHashedEcda(eip712Data)
  }

  /**
   * Verify signature using EIP712 typed data
   * and the publicKey
   *
   * (params are passed as an object)
   *
   * @param {string} signature: the signature to verify in hex
   * @param {any} eip712: the EIP712 typed data to verify against
   * @param {string} publicKey: the public key to verify against in hex
   * */
  public static async verifySignature({
    signature,
    eip712,
    publicKey,
  }: {
    signature: string /* in hex */
    eip712: any
    publicKey: string /* in hex */
  }): Promise<boolean> {
    const publicKeyInHex = publicKey.startsWith('0x')
      ? publicKey
      : `0x${publicKey}`

    const recoveredPubKey = await recoverTypedSignaturePubKey(eip712, signature)
    const recoveredPubKeyInHex = recoveredPubKey.startsWith('0x')
      ? recoveredPubKey
      : `0x${recoveredPubKey}`

    /** uncompressed/compressed key */
    if (publicKeyInHex.length !== recoveredPubKeyInHex.length) {
      return (
        recoveredPubKeyInHex.substring(0, publicKeyInHex.length) ===
        publicKeyInHex
      )
    }

    return publicKeyInHex === recoveredPubKeyInHex
  }

  /**
   * Verify signature using EIP712 typed data
   * and the publicKey
   *
   * (params are passed as an object)
   *
   * @param {string} signature: the signature to verify in hex
   * @param {any} eip712: the EIP712 typed data to verify against
   * @param {string} publicKey: the public key to verify against in hex
   * */
  public async verifyThisPkSignature({
    signature,
    eip712,
  }: {
    signature: string /* in hex */
    eip712: any
  }): Promise<boolean> {
    const publicKeyInHex = `0x${this.toPublicKey().toHex()}`
    const recoveredPubKey = await recoverTypedSignaturePubKey(eip712, signature)
    const recoveredPubKeyInHex = recoveredPubKey.startsWith('0x')
      ? recoveredPubKey
      : `0x${recoveredPubKey}`

    /** uncompressed/compressed key */
    if (publicKeyInHex.length !== recoveredPubKeyInHex.length) {
      return (
        recoveredPubKeyInHex.substring(0, publicKeyInHex.length) ===
        publicKeyInHex
      )
    }

    return publicKeyInHex === recoveredPubKeyInHex
  }

  /**
   * Verify cosmos signature EIP712 typed
   * data from the TxRaw and verify the signature
   * that's included in the TxRaw
   *
   * (params are passed as an object)
   *
   * @param {CosmosTxV1Beta1TxPb.TxRaw} txRaw: the signature to verify in hex
   * @param {object} signer: the public key and the account number to verify against
   **/
  public static async verifyCosmosSignature({
    txRaw,
    signer,
  }: {
    txRaw: CosmosTxV1Beta1TxPb.TxRaw
    signer: {
      accountNumber: number | string
      publicKey: string /* in base64 */
    }
  }): Promise<boolean> {
    const { body, authInfo, signatures } = getTransactionPartsFromTxRaw(txRaw)

    if (authInfo.signerInfos.length > 1 || signatures.length > 1) {
      throw new GeneralException(
        new Error('Validation of multiple signers is not supported'),
      )
    }

    if (body.messages.length > 1) {
      throw new GeneralException(
        new Error('Validation of multiple messages is not supported'),
      )
    }

    const getChainIds = () => {
      if (!body.extensionOptions.length) {
        return {
          chainId: ChainId.Mainnet,
          EvmChainId: EvmChainId.Mainnet,
        }
      }

      const extension = body.extensionOptions.find((extension) =>
        extension.typeUrl.includes('ExtensionOptionsWeb3Tx'),
      )

      if (!extension) {
        return {
          chainId: ChainId.Mainnet,
          EvmChainId: EvmChainId.Mainnet,
        }
      }

      const decodedExtension =
        InjectiveTypesV1Beta1TxExtPb.ExtensionOptionsWeb3Tx.fromBinary(
          extension.value,
        )

      const evmChainId = Number(decodedExtension.typedDataChainID) as EvmChainId

      const testnetChainIds: EvmChainId[] = [
        EvmChainId.Kovan,
        EvmChainId.Goerli,
        EvmChainId.Sepolia,
      ]

      return {
        evmChainId: EvmChainId,
        chainId: testnetChainIds.includes(evmChainId)
          ? ChainId.Testnet
          : ChainId.Mainnet,
      }
    }

    const { evmChainId, chainId } = getChainIds()
    const [signerInfo] = authInfo.signerInfos
    const [signature] = signatures
    const [msg] = body.messages
    const decodedMsg = MsgDecoder.decode(msg)

    const eip712TypedData = getEip712TypedData({
      msgs: [decodedMsg],
      fee: authInfo.fee,
      tx: {
        memo: body.memo,
        accountNumber: signer.accountNumber.toString(),
        sequence: signerInfo.sequence.toString(),
        timeoutHeight: body.timeoutHeight.toString(),
        chainId,
      },
      evmChainId: evmChainId as unknown as EvmChainId,
    })

    return await this.verifySignature({
      eip712: eip712TypedData,
      signature: uint8ArrayToHex(signature),
      publicKey: uint8ArrayToHex(base64ToUint8Array(signer.publicKey)),
    })
  }

  /**
   * Verify signature using ADR-36 sign doc
   * and the publicKey
   *
   * (params are passed as an object)
   *
   * @param {string} signature: the signature to verify in hex
   * @param {any} signDoc: the signDoc to verify against
   * @param {string} publicKey:the public key to verify against in hex
   * */
  public static verifyArbitrarySignature({
    signature,
    signDoc,
    publicKey,
  }: {
    signature: string /* in hex */
    signDoc: Uint8Array
    publicKey: string /* in hex */
  }): boolean {
    const sigHex = signature.startsWith('0x') ? signature : `0x${signature}`
    const pubHex = publicKey.startsWith('0x') ? publicKey : `0x${publicKey}`
    // @noble/curves: verify(signature, msgHash, publicKey) returns boolean
    return secp256k1.verify(
      toBytes(sigHex as Hash),
      toBytes(keccak256(signDoc)),
      toBytes(pubHex as Hash),
    )
  }
}
