import { bytesToHex } from '../encoding/hex.js'
import { UnexpectedResponseError } from '../errors/index.js'
import { decodeGatewayResponse } from './decodeGatewayResponse.js'
import { injectiveToEth, normalizeAddress } from '../encoding/address.js'
import {
  hashTypedData,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
} from '../encoding/eip712.js'
import type { PrepareEvmTxParams } from './gateway.js'
import type { Coin, TxFee, InjectiveTypedData } from '../types/index.js'

type GatewayTypedData = {
  readonly data: string
  readonly feePayer: string
}

export type PreparedTerms = {
  readonly fee: TxFee
  readonly sequence: bigint
  readonly accountNumber: bigint
  readonly timeoutHeight: bigint
}

type VerifiedTypedData = {
  readonly terms: PreparedTerms
  readonly typedData: InjectiveTypedData
}

const expectSame = (name: string, actual: unknown, expected: unknown): void => {
  // V1 has the numbers as strings.
  if (String(actual) !== String(expected)) {
    throw new UnexpectedResponseError(
      `The server prepared a transaction with another ${name}`,
    )
  }
}

/**
 * Without a payer the signer pays. The signer as the payer is as bad, as its
 * signature would also be a valid one of the payer.
 */
const assertPayer = (
  payer: unknown,
  feePayer: string,
  signerAddress: string,
): void => {
  if (!payer) {
    throw new UnexpectedResponseError(
      'The server prepared a transaction without a fee payer',
    )
  }

  expectSame('fee payer', payer, feePayer)

  if (
    injectiveToEth(normalizeAddress(feePayer)).toLowerCase() ===
    signerAddress.toLowerCase()
  ) {
    throw new UnexpectedResponseError(
      'The server made the signer the fee payer',
    )
  }
}

const parseTerms = (
  { message }: InjectiveTypedData,
  feePayer: string,
  {
    gas,
    memo,
    chainId,
    account,
    eip712Version,
    signerAddress,
    timeoutHeight,
  }: PrepareEvmTxParams,
): PreparedTerms => {
  const isV2 = eip712Version === 'v2'
  const context = isV2 ? JSON.parse(String(message.context)) : message
  const { fee } = context

  expectSame('chain id', context.chain_id, chainId)
  expectSame('memo', context.memo, memo)

  if (account) {
    expectSame('account number', context.account_number, account.accountNumber)
    expectSame('sequence', context.sequence, account.sequence)
  }

  // A zero in the request leaves the value up to the gateway.
  if (timeoutHeight > 0n) {
    expectSame('timeout height', context.timeout_height, timeoutHeight)
  }

  if (gas.limit) {
    expectSame('gas limit', fee.gas, gas.limit)
  }

  assertPayer(isV2 ? fee.payer : fee.feePayer, feePayer, signerAddress)

  return {
    sequence: BigInt(context.sequence),
    accountNumber: BigInt(context.account_number),
    timeoutHeight: BigInt(context.timeout_height),
    fee: {
      payer: feePayer,
      gas: BigInt(fee.gas),
      amount: (fee.amount ?? []).map(({ denom, amount }: Coin) => ({
        denom: String(denom),
        amount: String(amount),
      })),
    },
  }
}

const expectSameV2 = (
  { message }: InjectiveTypedData,
  requested: InjectiveTypedData,
): void => {
  expectSame('message', message.msgs, requested.message.msgs)
  expectSame('context', message.context, requested.message.context)
}

const expectSameV1 = (
  { types, message, primaryType }: InjectiveTypedData,
  requested: InjectiveTypedData,
): void => {
  const { domain } = requested
  const EIP712Domain = requested.types.EIP712Domain ?? []

  expectSame(
    'message',
    bytesToHex(
      hashTypedData({
        domain,
        message,
        primaryType,
        types: { ...types, EIP712Domain },
      }),
    ),
    bytesToHex(hashTypedData(requested)),
  )
}

export const verifyGatewayTypedData = (
  { data, feePayer }: GatewayTypedData,
  params: PrepareEvmTxParams,
): VerifiedTypedData => {
  const { memo, msgs, chainId, eip712Version, typedDataChainId } = params
  const isV2 = eip712Version === 'v2'
  const { prepared, terms } = decodeGatewayResponse('a transaction', () => {
    const typedData: InjectiveTypedData = JSON.parse(data)

    return {
      prepared: typedData,
      terms: parseTerms(typedData, feePayer, params),
    }
  })
  const build = isV2 ? buildEip712V2TypedData : buildEip712V1TypedData
  const requested = build({ ...terms, memo, msgs, chainId, typedDataChainId })

  decodeGatewayResponse('a transaction', () =>
    (isV2 ? expectSameV2 : expectSameV1)(prepared, requested),
  )

  return { terms, typedData: requested }
}
