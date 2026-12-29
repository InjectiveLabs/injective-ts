import { base64 } from '@scure/base'
import { utf8ToBytes } from '@noble/hashes/utils'
import { FEE_DENOM } from './gas.js'
import { PUBKEY_TYPE_URL } from '../encoding/tx.js'
import { stringifyGoJson } from '../encoding/json.js'
import { toProtoJsonMsgs } from '../encoding/eip712.js'
import { bytesToHex, hexToBytes } from '../encoding/hex.js'
import { pubKeyToInjectiveAddress } from '../encoding/address.js'
import { decodeGatewayResponse } from './decodeGatewayResponse.js'
import { verifyGatewayTypedData } from './verifyGatewayTypedData.js'
import { GrpcTransportError, SequenceMismatchError } from '../errors/index.js'
import {
  loadModule,
  executeGrpcRead,
  withLenientText,
  executeGrpcWrite,
} from '../transport/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { TxPrerequisitesFeeGrant } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_exchange_rpc_pb'
import type { BroadcastResult } from './broadcast.js'
import type {
  Hex,
  EncodedMsg,
  RequestOptions,
  InjectiveTypedData,
} from '../types/index.js'

export type TxPrerequisitesParams = {
  readonly chainId: string
  readonly address: string
  readonly rejectedFeeGrant?: RejectedFeeGrant
}

export type RejectedFeeGrant = {
  readonly revision: string
  readonly code: number
  readonly txHash?: string
}

export type AllowedMessages = 'all' | readonly string[]

export type GatewayFeeGrant = {
  readonly granter: string
  readonly revision: string
  readonly expiresAt: number
  readonly spendLimit?: bigint
  readonly allowedMessages: AllowedMessages
}

export type TxPrerequisites = {
  readonly feeGrant?: GatewayFeeGrant
  readonly position?: {
    readonly accountNumber: bigint
    readonly sequence: bigint
  }
  readonly height?: bigint
  readonly retryAfterMs: number
  readonly blockers: readonly string[]
}

export type GatewayFeePayer = {
  readonly address: string
  readonly pubKey: Uint8Array
}

export type GasRequest = {
  readonly price: bigint
  readonly limit?: bigint
}

export type PrepareEvmTxParams = {
  readonly chainId: string
  readonly typedDataChainId: number
  readonly eip712Version: 'v1' | 'v2'
  readonly signerAddress: Hex
  readonly msgs: readonly EncodedMsg[]
  readonly memo: string
  readonly timeoutHeight: bigint
  readonly gas: GasRequest
  readonly account?: {
    readonly accountNumber: bigint
    readonly sequence: bigint
  }
}

export type PreparedEvmTx = {
  readonly typedData: InjectiveTypedData
  readonly pubKeyType: string
  readonly feePayer: string
  readonly feePayerSig: string
}

export type BroadcastEvmTxParams = {
  readonly typedDataChainId: number
  readonly msgs: readonly EncodedMsg[]
  readonly prepared: PreparedEvmTx
  readonly pubKey: Uint8Array
  readonly signature: Hex
}

export type BootstrapCosmosAccountParams = {
  readonly senderAddress: string
  readonly msgs: readonly EncodedMsg[]
  readonly memo: string
  readonly timeoutHeight: bigint
  readonly gas: GasRequest
}

export type BroadcastCosmosTxParams = {
  readonly senderAddress: string
  readonly txBytes: Uint8Array
  readonly pubKey: Uint8Array
  readonly signature: Uint8Array
}

const SCHEMA_VERSION = '1'

const loadClient = async (transport: RpcTransport) => {
  const { InjectiveExchangeRPCClient } = await loadModule(
    () =>
      import('@injectivelabs/indexer-proto-ts-v2/generated/injective_exchange_rpc_pb.client'),
  )

  return new InjectiveExchangeRPCClient(transport)
}

const encodeMsgs = (msgs: readonly EncodedMsg[]): Uint8Array[] =>
  toProtoJsonMsgs(msgs).map((msg) => utf8ToBytes(stringifyGoJson(msg)))

const toGatewayFee = (
  { price, limit = 0n }: GasRequest,
  { delegateFee }: { readonly delegateFee: boolean },
) => ({
  delegateFee,
  gas: limit,
  price: [{ denom: FEE_DENOM, amount: price.toString() }],
})

const toAllowedMessages = (typeUrls: readonly string[]): AllowedMessages =>
  typeUrls.length === 0 ? 'all' : typeUrls

/** The gateway sends keys as hex, with or without prefix, or as base64. */
const decodeFeePayer = (key: string): GatewayFeePayer =>
  decodeGatewayResponse('a public key', () => {
    const pubKey = /^(0x)?[0-9a-f]{66}$/i.test(key)
      ? hexToBytes(key)
      : base64.decode(key)

    return { pubKey, address: pubKeyToInjectiveAddress(pubKey) }
  })

const toFeeGrant = (
  {
    revision,
    spendLimit,
    expiresAtMs,
    granterAddress,
    granteeAddress,
    allowedMessages,
  }: TxPrerequisitesFeeGrant,
  address: string,
): GatewayFeeGrant => {
  if (granteeAddress && granteeAddress !== address) {
    throw new TypeError('The fee grant is for another account')
  }

  return {
    revision,
    granter: granterAddress,
    allowedMessages: toAllowedMessages(allowedMessages),
    expiresAt: expiresAtMs ? Number(BigInt(expiresAtMs)) : Infinity,
    ...(spendLimit && {
      spendLimit:
        spendLimit.denom === FEE_DENOM ? BigInt(spendLimit.amount) : 0n,
    }),
  }
}

export const prepareTxPrerequisites = async (
  transport: RpcTransport,
  { chainId, address, rejectedFeeGrant }: TxPrerequisitesParams,
  options?: RequestOptions,
): Promise<TxPrerequisites> => {
  const client = await loadClient(transport)
  const response = await executeGrpcRead(
    (rpcOptions) =>
      client.prepareTxPrerequisites(
        {
          chainId,
          address,
          requestFeeGrant: true,
          knownRevision: '',
          timeoutInBlocks: 0n,
          schemaVersion: SCHEMA_VERSION,
          ...(rejectedFeeGrant && {
            rejectedFeeGrant: {
              chainCode: rejectedFeeGrant.code,
              revision: rejectedFeeGrant.revision,
              transactionHash: rejectedFeeGrant.txHash ?? '',
            },
          }),
        },
        rpcOptions,
      ).response,
    options,
  )

  return decodeGatewayResponse('transaction prerequisites', () => {
    const { account, feeGrant, blockers, retryAfterMs, transactionContext } =
      response
    const height = transactionContext?.block?.height

    return {
      retryAfterMs: Number(retryAfterMs),
      blockers: blockers.map(({ code }) => code),
      ...(height && { height: BigInt(height) }),
      ...(feeGrant?.granterAddress && {
        feeGrant: toFeeGrant(feeGrant, address),
      }),
      ...(account?.address === address &&
        account.accountNumber &&
        account.sequence && {
          position: {
            sequence: BigInt(account.sequence),
            accountNumber: BigInt(account.accountNumber),
          },
        }),
    }
  })
}

export const getFeePayer = async (
  transport: RpcTransport,
  options?: RequestOptions,
): Promise<GatewayFeePayer> => {
  const client = await loadClient(transport)
  const { feePayerPubKey } = await executeGrpcRead(
    (rpcOptions) => client.getFeePayer({}, rpcOptions).response,
    options,
  )

  if (!feePayerPubKey?.key) {
    throw new GrpcTransportError('Fee delegation has no fee payer')
  }

  return decodeFeePayer(feePayerPubKey.key)
}

export const prepareEvmDelegatedTx = async (
  transport: RpcTransport,
  params: PrepareEvmTxParams,
  options?: RequestOptions,
): Promise<PreparedEvmTx> => {
  const {
    gas,
    memo,
    msgs,
    account,
    eip712Version,
    signerAddress,
    timeoutHeight,
    typedDataChainId,
  } = params
  const client = await loadClient(transport)
  const request = {
    memo,
    signerAddress,
    timeoutHeight,
    msgs: encodeMsgs(msgs),
    eip712Wrapper: eip712Version,
    chainId: BigInt(typedDataChainId),
    sequence: account?.sequence ?? 0n,
    accountNumber: account?.accountNumber ?? 0n,
    fee: toGatewayFee(gas, { delegateFee: true }),
    skipSimulation: gas.limit !== undefined,
  }
  const response = await executeGrpcWrite(
    (rpcOptions) => client.prepareTx(request, rpcOptions).response,
    options,
  ).catch((error: unknown) => {
    throw error instanceof SequenceMismatchError
      ? new SequenceMismatchError(error.message, {
          cause: error,
          code: error.code,
          rawLog: error.rawLog,
          codespace: error.codespace,
        })
      : error
  })

  return {
    typedData: verifyGatewayTypedData(response, params).typedData,
    feePayer: response.feePayer,
    feePayerSig: response.feePayerSig,
    pubKeyType: response.pubKeyType || PUBKEY_TYPE_URL,
  }
}

export const broadcastEvmDelegatedTx = async (
  transport: RpcTransport,
  { msgs, pubKey, prepared, signature, typedDataChainId }: BroadcastEvmTxParams,
  options?: RequestOptions,
): Promise<BroadcastResult> => {
  const client = await loadClient(transport)
  const request = {
    signature,
    mode: 'sync',
    signMode: '',
    msgs: encodeMsgs(msgs),
    chainId: BigInt(typedDataChainId),
    feePayer: prepared.feePayer,
    feePayerSig: prepared.feePayerSig,
    pubKey: { type: prepared.pubKeyType, key: bytesToHex(pubKey) },
    tx: utf8ToBytes(
      stringifyGoJson({ ...prepared.typedData.message, msgs: null }),
    ),
  }

  return executeGrpcWrite(
    (rpcOptions) =>
      client.broadcastTx(request, withLenientText(rpcOptions)).response,
    options,
  )
}

export const bootstrapMissingCosmosAccount = async (
  transport: RpcTransport,
  {
    gas,
    memo,
    msgs,
    senderAddress,
    timeoutHeight,
  }: BootstrapCosmosAccountParams,
  options?: RequestOptions,
): Promise<void> => {
  const client = await loadClient(transport)
  const request = {
    memo,
    chainId: 0n,
    senderAddress,
    timeoutHeight,
    fee: toGatewayFee(gas, { delegateFee: false }),
    msgs: encodeMsgs(msgs),
  }

  await executeGrpcWrite(
    (rpcOptions) => client.prepareCosmosTx(request, rpcOptions).response,
    options,
  )
}

export const broadcastCosmosDelegatedTx = async (
  transport: RpcTransport,
  { pubKey, txBytes, signature, senderAddress }: BroadcastCosmosTxParams,
  options?: RequestOptions,
): Promise<BroadcastResult> => {
  const client = await loadClient(transport)
  const request = {
    tx: txBytes,
    senderAddress,
    signature: bytesToHex(signature),
    pubKey: { type: PUBKEY_TYPE_URL, key: bytesToHex(pubKey) },
  }

  return executeGrpcWrite(
    (rpcOptions) =>
      client.broadcastCosmosTx(request, withLenientText(rpcOptions)).response,
    options,
  )
}
