import { abortable } from './async.js'
import { assertAccount } from '../signers/assertAccount.js'
import {
  recoverPubKey,
  normalizeRecoverableSignature,
} from '../encoding/signature.js'
import {
  SignerError,
  mapWalletError,
  WrongChainError,
  InjectiveClientError,
} from '../errors/index.js'
import {
  hexToBytes,
  buildTxBody,
  buildSignDoc,
  hashTypedData,
  buildAuthInfo,
  ethToInjective,
  buildStdSignDoc,
  normalizeAddress,
  encodeWeb3Extension,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import type { SignModeName, TxSignerInfo } from '../encoding/index.js'
import type {
  Hex,
  TxFee,
  Signer,
  EncodedMsg,
  Eip712Signer,
  SignDocBytes,
  DigestSigner,
  NetworkConfig,
  CosmosAminoSigner,
  CosmosDirectSigner,
  InjectiveTypedData,
  FeePayerCoSignContext,
} from '../types/index.js'

export type CosmosSigner = CosmosDirectSigner | CosmosAminoSigner | DigestSigner

export type CosmosAccount = {
  readonly type: 'cosmos'
  readonly signer: CosmosSigner
  readonly address: string
  readonly signMode: SignModeName
  readonly pubKey: Uint8Array
}

export type Eip712Account = {
  readonly type: 'eip712'
  readonly signer: Eip712Signer
  readonly address: string
  readonly signMode: SignModeName
  readonly pubKey?: Uint8Array
  readonly typedDataChainId: number
}

export type TxAccount = CosmosAccount | Eip712Account

export type TxContent = {
  readonly chainId: string
  readonly msgs: readonly EncodedMsg[]
  readonly memo: string
  readonly timeoutHeight: bigint
  readonly fee: TxFee
}

export type AccountPosition = {
  readonly accountNumber: bigint
  readonly sequence: bigint
}

export type PayerInfo = {
  readonly pubKey: Uint8Array
  readonly sequence: bigint
}

type EncodeTxParams = {
  readonly pubKey: Uint8Array
  readonly sequence: bigint
  readonly payer?: PayerInfo
  readonly feePayerSig?: Uint8Array
}

export type EncodedTx = {
  readonly bodyBytes: Uint8Array
  readonly authInfoBytes: Uint8Array
}

export type CoSign = (context: FeePayerCoSignContext) => Promise<Uint8Array>

export type SignedTx = EncodedTx & {
  readonly signature: Uint8Array
}

const recoveredPubKeys = /* @__PURE__ */ new WeakMap<Signer, Uint8Array>()

export const askSigner = async <T>(
  request: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  try {
    return await abortable(request(), signal)
  } catch (error) {
    throw error instanceof InjectiveClientError ? error : mapWalletError(error)
  }
}

const resolveTypedDataChainId = async (
  signer: Eip712Signer,
  { evmChainId, ethereumChainId }: NetworkConfig,
): Promise<number> => {
  if (signer.signsForAnyChain) {
    return evmChainId
  }

  const chainId = (await signer.getChainId?.()) ?? ethereumChainId

  if (chainId !== evmChainId && chainId !== ethereumChainId) {
    throw new WrongChainError(
      `The wallet is connected to the chain ${chainId}. Switch it to ` +
        `${evmChainId} or ${ethereumChainId}`,
      {
        walletChainId: chainId,
        supportedChainIds: [evmChainId, ethereumChainId],
      },
    )
  }

  return chainId
}

export const assertWalletChain = async (
  signer: Signer,
  network: NetworkConfig,
  signal?: AbortSignal,
): Promise<void> => {
  if (signer.type === 'eip712') {
    await askSigner(() => resolveTypedDataChainId(signer, network), signal)
  }
}

const findPubKey = async (
  signer: Eip712Signer,
  address: string,
): Promise<Uint8Array | undefined> => {
  const recovered = recoveredPubKeys.get(signer)

  if (recovered && pubKeyToInjectiveAddress(recovered) === address) {
    return recovered
  }

  const pubKey = await signer.getPubKey?.()

  if (pubKey) {
    assertAccount(address, pubKeyToInjectiveAddress(pubKey))
  }

  return pubKey
}

export const getSignMode = (signer: Signer): SignModeName => {
  if (signer.type === 'eip712') {
    return signer.eip712Version === 'v1' ? 'aminoJson' : 'eip712V2'
  }

  return signer.type === 'cosmos-amino' ? 'aminoJson' : 'direct'
}

export const resolveAccount = (
  signer: Signer,
  network: NetworkConfig,
  signal?: AbortSignal,
): Promise<TxAccount> =>
  askSigner(async () => {
    const signMode = getSignMode(signer)

    if (signer.type !== 'eip712') {
      const { address, pubKey } = await signer.getAccount()

      return {
        signer,
        pubKey,
        signMode,
        type: 'cosmos',
        address: normalizeAddress(address),
      }
    }

    const address = ethToInjective(await signer.getAddress())
    const typedDataChainId = await resolveTypedDataChainId(signer, network)
    const pubKey = await findPubKey(signer, address)

    return {
      signer,
      address,
      signMode,
      type: 'eip712',
      typedDataChainId,
      ...(pubKey && { pubKey }),
    }
  }, signal)

export const encodeTx = (
  account: TxAccount,
  { fee, memo, msgs, timeoutHeight }: TxContent,
  { payer, pubKey, sequence, feePayerSig }: EncodeTxParams,
): EncodedTx => {
  const signerInfos: TxSignerInfo[] = [
    { pubKey, sequence, signMode: account.signMode },
    ...(payer ? [{ ...payer, signMode: 'direct' as const }] : []),
  ]

  if (account.type === 'cosmos') {
    return {
      bodyBytes: buildTxBody({ msgs, memo, timeoutHeight }),
      authInfoBytes: buildAuthInfo({ fee, signerInfos }),
    }
  }

  const { payer: feePayer, ...authInfoFee } = fee

  return {
    bodyBytes: buildTxBody({
      msgs,
      memo,
      timeoutHeight,
      extensionOptions: [
        encodeWeb3Extension({
          feePayer,
          feePayerSig,
          typedDataChainId: account.typedDataChainId,
        }),
      ],
    }),
    // With a payer here, the chain would expect them as a second signer.
    authInfoBytes: buildAuthInfo({ signerInfos, fee: authInfoFee }),
  }
}

export const signDirect = async (
  { signer, address }: CosmosAccount,
  signDoc: SignDocBytes,
): Promise<SignedTx> => {
  if (signer.type === 'cosmos-direct') {
    const { signed, signature } = await signer.signDirect(address, signDoc)

    // Wallets may edit the fee, so only what they signed is valid.
    return {
      signature,
      bodyBytes: signed.bodyBytes,
      authInfoBytes: signed.authInfoBytes,
    }
  }

  if (signer.type === 'digest') {
    const { bodyBytes, authInfoBytes } = signDoc
    const signature = await signer.signDigest(
      computeDirectSignDigest(buildSignDoc(signDoc)),
    )

    return { signature, bodyBytes, authInfoBytes }
  }

  throw new SignerError(`Can't sign directly with a ${signer.type} signer`)
}

const signAmino = async (
  account: CosmosAccount,
  signer: CosmosAminoSigner,
  content: TxContent,
  position: AccountPosition,
  payer?: PayerInfo,
): Promise<SignedTx> => {
  const { signed, signature } = await signer.signAmino(
    account.address,
    buildStdSignDoc({ ...content, ...position }),
  )
  const { fee, memo, sequence, timeout_height: timeoutHeight = '0' } = signed

  // Wallets may edit the fee and the memo, so only what they signed is valid.
  return {
    signature,
    ...encodeTx(
      account,
      {
        ...content,
        memo,
        fee: { ...fee, gas: BigInt(fee.gas) },
        timeoutHeight: BigInt(timeoutHeight),
      },
      { payer, pubKey: account.pubKey, sequence: BigInt(sequence) },
    ),
  }
}

export const signCosmosTx = (
  account: CosmosAccount,
  content: TxContent,
  position: AccountPosition,
  { payer, signal }: { payer?: PayerInfo; signal?: AbortSignal } = {},
): Promise<SignedTx> =>
  askSigner(async () => {
    const { signer, pubKey } = account

    if (signer.type === 'cosmos-amino') {
      return signAmino(account, signer, content, position, payer)
    }

    return signDirect(account, {
      chainId: content.chainId,
      accountNumber: position.accountNumber,
      ...encodeTx(account, content, {
        payer,
        pubKey,
        sequence: position.sequence,
      }),
    })
  }, signal)

export type RecoveredSignature = {
  readonly signature: Hex
  readonly pubKey: Uint8Array
}

type SignatureRequest = {
  readonly address: string
  readonly digest: Uint8Array
  readonly sign: () => Promise<string>
  readonly signal?: AbortSignal
}

export const requestSignature = async ({
  sign,
  digest,
  signal,
  address,
}: SignatureRequest): Promise<RecoveredSignature> => {
  const signature = await askSigner(sign, signal)
  const pubKey = recoverPubKey(digest, signature)

  assertAccount(address, pubKeyToInjectiveAddress(pubKey))

  return { pubKey, signature: normalizeRecoverableSignature(signature) }
}

export const signTypedData = async (
  { signer, address }: Eip712Account,
  typedData: InjectiveTypedData,
  signal?: AbortSignal,
): Promise<RecoveredSignature> => {
  const signed = await requestSignature({
    signal,
    address,
    digest: hashTypedData(typedData),
    sign: () => signer.signTypedData(typedData),
  })

  recoveredPubKeys.set(signer, signed.pubKey)

  return signed
}

export type SignEip712Options = {
  readonly coSign?: CoSign
  readonly payerAccountNumber?: bigint
  readonly signal?: AbortSignal
}

export const signEip712Tx = async (
  account: Eip712Account,
  content: TxContent,
  position: AccountPosition,
  { coSign, signal, payerAccountNumber }: SignEip712Options = {},
): Promise<SignedTx> => {
  const buildTypedData =
    account.signMode === 'aminoJson'
      ? buildEip712V1TypedData
      : buildEip712V2TypedData
  const typedData = buildTypedData({
    ...content,
    ...position,
    typedDataChainId: account.typedDataChainId,
  })
  const { signature, pubKey } = await signTypedData(account, typedData, signal)
  const { payer } = content.fee
  const signer = { pubKey, sequence: position.sequence }
  const feePayerSig =
    payer && coSign
      ? await coSign({
          typedData,
          feePayer: payer,
          signDoc: {
            ...encodeTx(account, content, signer),
            chainId: content.chainId,
            accountNumber: payerAccountNumber ?? position.accountNumber,
          },
        })
      : undefined

  return {
    signature: hexToBytes(signature),
    ...encodeTx(account, content, { ...signer, feePayerSig }),
  }
}
