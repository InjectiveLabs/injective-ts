import { base64 } from '@scure/base'
import { utf8ToBytes } from '@noble/hashes/utils'
import { FEE_DENOM } from './gas.js'
import { PUBKEY_TYPE_URL } from '../encoding/tx.js'
import { stringifyGoJson } from '../encoding/json.js'
import { bytesToHex, hexToBytes } from '../encoding/hex.js'
import { pubKeyToInjectiveAddress } from '../encoding/address.js'
import { GrpcTransportError, UnexpectedResponseError } from '../errors/index.js'
import {
  loadModule,
  executeGrpcRead,
  executeGrpcWrite,
} from '../transport/index.js'
import {
  wrapV2Message,
  toProtoJsonMsg,
  stringifyV2Msgs,
} from '../encoding/eip712.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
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
  readonly requestFeeGrant?: boolean
}

export type AllowedMessages = 'all' | readonly string[]

export type TxPrerequisites = {
  readonly feeGrant?: {
    readonly granter: string
    readonly allowedMessages: AllowedMessages
  }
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
  msgs.map((msg, index) =>
    utf8ToBytes(stringifyGoJson(toProtoJsonMsg(msg, index))),
  )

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

const decode = <T>(subject: string, run: () => T): T => {
  try {
    return run()
  } catch (error) {
    throw error instanceof UnexpectedResponseError
      ? error
      : new UnexpectedResponseError(
          `The fee delegation service returned ${subject} that is not valid`,
          { cause: error },
        )
  }
}

/** The gateway sends keys as hex, with or without prefix, or as base64. */
const decodeFeePayer = (key: string): GatewayFeePayer =>
  decode('a public key', () => {
    const pubKey = /^(0x)?[0-9a-f]{66}$/i.test(key)
      ? hexToBytes(key)
      : base64.decode(key)

    return { pubKey, address: pubKeyToInjectiveAddress(pubKey) }
  })

const verifyAndParseGatewayTypedData = (
  json: string,
  {
    msgs,
    chainId,
    account,
    eip712Version,
    typedDataChainId,
  }: PrepareEvmTxParams,
): InjectiveTypedData =>
  decode('a transaction', () => {
    const typedData = JSON.parse(json)
    const { domain, message } = typedData
    const isV2 = eip712Version === 'v2'
    const context = isV2 ? JSON.parse(message.context) : message

    const expect = (name: string, actual: unknown, expected: unknown): void => {
      // V1 has the numbers as strings.
      if (String(actual) !== String(expected)) {
        throw new UnexpectedResponseError(
          `The fee delegation service prepared a transaction with another ${name}`,
        )
      }
    }

    expect('chain id', context.chain_id, chainId)

    if (account) {
      expect('account number', context.account_number, account.accountNumber)
      expect('sequence', context.sequence, account.sequence)
    }

    if (isV2) {
      expect('message', message.msgs, stringifyV2Msgs(msgs))

      return wrapV2Message(message, typedDataChainId)
    }

    // The gateway sends it as a hex string, which not every wallet accepts.
    return {
      ...typedData,
      domain: { ...domain, chainId: Number(domain.chainId) },
    }
  })

export const prepareTxPrerequisites = async (
  transport: RpcTransport,
  { chainId, address, requestFeeGrant = false }: TxPrerequisitesParams,
  options?: RequestOptions,
): Promise<TxPrerequisites> => {
  const client = await loadClient(transport)
  const { feeGrant, blockers, retryAfterMs } = await executeGrpcRead(
    (rpcOptions) =>
      client.prepareTxPrerequisites(
        {
          chainId,
          address,
          requestFeeGrant,
          knownRevision: '',
          timeoutInBlocks: 0n,
          schemaVersion: SCHEMA_VERSION,
        },
        rpcOptions,
      ).response,
    options,
  )

  return {
    retryAfterMs: Number(retryAfterMs),
    blockers: blockers.map(({ code }) => code),
    ...(feeGrant?.granterAddress && {
      feeGrant: {
        granter: feeGrant.granterAddress,
        allowedMessages: toAllowedMessages(feeGrant.allowedMessages),
      },
    }),
  }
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
  )

  return {
    typedData: verifyAndParseGatewayTypedData(response.data, params),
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
    (rpcOptions) => client.broadcastTx(request, rpcOptions).response,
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
    (rpcOptions) => client.broadcastCosmosTx(request, rpcOptions).response,
    options,
  )
}
