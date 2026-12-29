import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { submitInOrder } from './submit.js'
import { executeRouted } from './pipeline.js'
import { emit, createContent } from './run.js'
import { submitTxBytes } from './broadcast.js'
import { PLACEHOLDER_PUB_KEY } from './estimate.js'
import { hashTypedData } from '../encoding/eip712.js'
import { recoverPubKey } from '../encoding/signature.js'
import { TxStage, FeeModeType } from '../types/index.js'
import { bytesToHex, hexToBytes } from '../encoding/hex.js'
import { decodeGatewayResponse } from './decodeGatewayResponse.js'
import { encodeTx, signCosmosTx, signTypedData } from './signing.js'
import { verifyGatewayTypedData } from './verifyGatewayTypedData.js'
import {
  injectiveToEth,
  pubKeyToInjectiveAddress,
} from '../encoding/address.js'
import {
  invalid,
  SignerError,
  SequenceMismatchError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { TxRun, TxContext } from './run.js'
import type {
  CosmosAccount,
  Eip712Account,
  AccountPosition,
} from './signing.js'
import type {
  TxReceipt,
  EncodedMsg,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../types/index.js'

export type PreparationSigner = {
  readonly address: string
  readonly pubKey: Uint8Array
  readonly position: AccountPosition
  readonly payerPosition?: AccountPosition
}

export type PreparedTx = {
  readonly tx: Uint8Array
  readonly feePayer: string
  readonly payerAccountNumber: bigint
}

export type PreparedTypedData = {
  readonly data: string
  readonly feePayer: string
  readonly feePayerSig: string
}

export type PreparedCall = {
  readonly sender: string
  readonly standIn: EncodedMsg
  readonly prepareTx: (
    signer: PreparationSigner,
    options: { readonly isSession: boolean },
  ) => Promise<PreparedTx>
  readonly prepareTypedData: (
    signer: PreparationSigner,
    options: Pick<Eip712Account, 'typedDataChainId'> & {
      readonly eip712Version: 'v1' | 'v2'
    },
  ) => Promise<PreparedTypedData>
  readonly verifyCall: (
    json: string,
    session?: Pick<CosmosAccount, 'address'>,
  ) => EncodedMsg | Promise<EncodedMsg>
}

type SignedBytes = {
  readonly txBytes: Uint8Array
  readonly payer?: AccountPosition
}

const isSameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  bytesToHex(a) === bytesToHex(b)

const reject = (what: string): UnexpectedResponseError =>
  new UnexpectedResponseError(`The server prepared a transaction ${what}`)

const readDirectCall = (
  { typeUrl, value }: Pick<EncodedMsg, 'typeUrl' | 'value'>,
  isSession: boolean,
): string => {
  const [msg = { typeUrl, value }] = isSession
    ? MsgExec.fromBinary(value).msgs
    : []

  return MsgExecuteContractCompat.fromBinary(msg.value).msg
}

const verifyPreparedTx = async (
  run: TxRun,
  account: CosmosAccount,
  { sender, verifyCall }: PreparedCall,
  prepared: PreparedTx,
  position: AccountPosition,
) => {
  const isSession = run.isSession === true
  const decoded = decodeGatewayResponse('a transaction', () => {
    const { signatures, ...tx } = TxRaw.fromBinary(prepared.tx)
    const { messages, timeoutHeight } = TxBody.fromBinary(tx.bodyBytes)
    const { fee, signerInfos } = AuthInfo.fromBinary(tx.authInfoBytes)
    const { publicKey, sequence } = signerInfos[1]!
    const pubKey = PubKey.fromBinary(publicKey!.value).key
    const payerSignature = signatures[1]

    if (!payerSignature?.length) {
      throw reject('that its fee payer did not sign')
    }

    return {
      ...tx,
      timeoutHeight,
      payerSignature,
      payer: { pubKey, sequence },
      call: readDirectCall(messages[0]!, isSession),
      fee: {
        gas: fee!.gasLimit,
        amount: fee!.amount,
        payer: pubKeyToInjectiveAddress(pubKey),
      },
    }
  })
  const { fee, call, payer, bodyBytes, authInfoBytes, timeoutHeight } = decoded

  if (
    fee.payer !== prepared.feePayer ||
    fee.payer === account.address ||
    fee.payer === sender
  ) {
    throw reject('with another fee payer')
  }

  if (timeoutHeight === 0n) {
    throw reject('that never times out')
  }

  const msgs = [await verifyCall(call, isSession ? account : undefined)]
  const content = createContent({ ...run, msgs }, fee, timeoutHeight)
  const requested = encodeTx(account, content, {
    payer,
    pubKey: account.pubKey,
    sequence: position.sequence,
  })

  if (
    !isSameBytes(bodyBytes, requested.bodyBytes) ||
    !isSameBytes(authInfoBytes, requested.authInfoBytes)
  ) {
    throw reject('that was not asked for')
  }

  return { ...decoded, content }
}

const signPreparedTx = async (
  run: TxRun,
  account: CosmosAccount,
  call: PreparedCall,
  signer: PreparationSigner,
): Promise<SignedBytes> => {
  const { position } = signer
  const { signal } = run.request
  const prepared = await call.prepareTx(signer, {
    isSession: run.isSession === true,
  })
  const { payer, content, bodyBytes, authInfoBytes, payerSignature } =
    await verifyPreparedTx(run, account, call, prepared, position)

  emit(run, { stage: TxStage.signing })

  const signed = await signCosmosTx(account, content, position, {
    payer,
    signal,
  })

  if (
    !isSameBytes(signed.bodyBytes, bodyBytes) ||
    !isSameBytes(signed.authInfoBytes, authInfoBytes)
  ) {
    throw new SignerError('The wallet changed the transaction')
  }

  return {
    payer: {
      sequence: payer.sequence,
      accountNumber: prepared.payerAccountNumber,
    },
    txBytes: TxRaw.toBinary({
      bodyBytes,
      authInfoBytes,
      signatures: [signed.signature, payerSignature],
    }),
  }
}

const readTypedDataCall = (data: string, isV2: boolean): string => {
  const { message } = JSON.parse(data)
  const [msg] = isV2 ? JSON.parse(message.msgs) : message.msgs
  const { msg: call } = isV2 ? msg : msg.value

  return String(call)
}

const signPreparedTypedData = async (
  run: TxRun,
  account: Eip712Account,
  { verifyCall, prepareTypedData }: PreparedCall,
  signer: PreparationSigner,
): Promise<SignedBytes> => {
  const { address, typedDataChainId } = account
  const { position } = signer
  const { network, options, request } = run
  const eip712Version = account.signMode === 'aminoJson' ? 'v1' : 'v2'
  const prepared = await prepareTypedData(signer, {
    eip712Version,
    typedDataChainId,
  })
  const msgs = [
    await verifyCall(
      decodeGatewayResponse('a transaction', () =>
        readTypedDataCall(prepared.data, eip712Version === 'v2'),
      ),
    ),
  ]
  const { terms, typedData } = verifyGatewayTypedData(prepared, {
    msgs,
    eip712Version,
    typedDataChainId,
    account: position,
    gas: { price: 0n },
    timeoutHeight: 0n,
    chainId: network.chainId,
    memo: options.memo ?? '',
    signerAddress: injectiveToEth(address),
  })
  const digest = hashTypedData(typedData)

  if (terms.timeoutHeight === 0n) {
    throw reject('that never times out')
  }

  if (
    !isSameBytes(
      decodeGatewayResponse('a transaction', () =>
        hashTypedData(JSON.parse(prepared.data)),
      ),
      digest,
    )
  ) {
    throw reject('that was not asked for')
  }

  const feePayerSig = decodeGatewayResponse('a signature', () => {
    const payer = pubKeyToInjectiveAddress(
      recoverPubKey(digest, prepared.feePayerSig),
    )

    if (payer !== prepared.feePayer) {
      throw reject('that its fee payer did not sign')
    }

    return hexToBytes(prepared.feePayerSig)
  })

  emit(run, { stage: TxStage.signing })

  const { pubKey, signature } = await signTypedData(
    account,
    typedData,
    request.signal,
  )

  return {
    txBytes: TxRaw.toBinary({
      ...encodeTx(
        account,
        createContent({ ...run, msgs }, terms.fee, terms.timeoutHeight),
        { pubKey, feePayerSig, sequence: position.sequence },
      ),
      signatures: [hexToBytes(signature)],
    }),
  }
}

const submitPrepared = (run: TxRun, call: PreparedCall): Promise<string> => {
  const { account, manager, network } = run
  const { address, pubKey = hexToBytes(PLACEHOLDER_PUB_KEY) } = account
  let rejected:
    | Pick<PreparationSigner, 'position' | 'payerPosition'>
    | undefined

  if (account.type === 'cosmos' && account.signer.type === 'cosmos-amino') {
    throw invalid(
      'signer',
      'A wallet that signs Amino can not sign this. Use a session, or a ' +
        'wallet that signs directly',
    )
  }

  return submitInOrder(run, { addresses: [address] }, async (reserve) => {
    if (rejected) {
      const { accountNumber, sequence } = rejected.position

      manager.observe(network.chainId, address, accountNumber, sequence)
    }

    const position = await reserve(address)
    const signer: PreparationSigner = {
      pubKey,
      address,
      position,
      payerPosition: rejected?.payerPosition,
    }
    const { payer, txBytes } =
      account.type === 'eip712'
        ? await signPreparedTypedData(run, account, call, signer)
        : await signPreparedTx(run, account, call, signer)

    try {
      const txHash = await submitTxBytes(run, txBytes, run.request)

      manager.commit(position)

      return txHash
    } catch (error) {
      if (
        payer &&
        error instanceof SequenceMismatchError &&
        error.expectedSequence !== undefined &&
        error.gotSequence === payer.sequence &&
        error.gotSequence !== position.sequence
      ) {
        rejected = {
          position,
          payerPosition: { ...payer, sequence: error.expectedSequence },
        }
      }

      throw error
    }
  })
}

export const executePrepared = (
  context: TxContext,
  call: PreparedCall,
  options: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> =>
  executeRouted(
    [
      context,
      [call.standIn],
      { ...options, feeMode: { type: FeeModeType.feeDelegation } },
    ],
    async (run) => ({
      txHash: await submitPrepared(run, call),
    }),
  )
