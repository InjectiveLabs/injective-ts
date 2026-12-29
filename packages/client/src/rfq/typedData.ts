import { bytesToHex } from '../encoding/hex.js'
import { injectiveToEth } from '../encoding/address.js'
import type { RfqDirection } from './order.js'
import type { TypedData, Eip712TypedDataField } from '../types/index.js'

/*
 * What the contract hashes itself, so names, types and order are part of the
 * signature.
 */

export type SignedTakerIntent = {
  readonly taker: string
  readonly epoch: bigint
  readonly rfqId: bigint
  readonly marketId: string
  readonly subaccountNonce: number
  readonly laneVersion: bigint
  readonly deadlineMs: bigint
  readonly direction: RfqDirection
  readonly quantity: string
  readonly worstPrice: string
  readonly minFillQuantity: string
  readonly triggerKind: TriggerKind
  readonly triggerPrice: string
  readonly cid?: string
}

export type SignedRfqRequest = {
  readonly taker: string
  readonly requestId: Uint8Array
  readonly createdAtMs: bigint
  readonly deadlineMs: bigint
  readonly marketId: string
  readonly subaccountNonce: number
  readonly direction: RfqDirection
  readonly quantity: string
  readonly margin: string
  readonly worstPrice: string
  readonly minFillQuantity: string
  readonly cid?: string
  readonly allowedRelayer: string
  readonly maxFeeRate?: string
  readonly maxTakerFunds?: string
}

export type RfqDomain = {
  readonly contract: string
  readonly evmChainId: number
}

export type TriggerKind = 'gte' | 'lte'

export const INTENT_VERSION = 1
export const SIGNED_REQUEST_VERSION = 2
export const TAKER_NONCE_WINDOW_MS = 60_000n

const NO_CAP = '0'
const NO_ACTION = 0
const NO_MARGIN = '0'
const ANY_RELAYER = `0x${'0'.repeat(40)}`
const DIRECTIONS = { long: 0, short: 1 } as const
const TRIGGER_KINDS = { gte: 1, lte: 2 } as const

const DOMAIN_NAME = { name: 'RFQ', version: '1' } as const

const parseFields = (fields: string): readonly Eip712TypedDataField[] =>
  fields.split(',').map((field) => {
    const [type = '', name = ''] = field.split(' ')

    return { name, type }
  })

const buildDomain = ({ contract, evmChainId }: RfqDomain) => ({
  fields: parseFields(
    'string name,string version,uint256 chainId,address verifyingContract',
  ),
  domain: {
    ...DOMAIN_NAME,
    chainId: evmChainId,
    verifyingContract: injectiveToEth(contract),
  },
})

export const buildTakerIntentTypedData = (
  intent: SignedTakerIntent,
  target: RfqDomain,
): TypedData => {
  const { fields, domain } = buildDomain(target)

  return {
    domain,
    primaryType: 'SignedTakerIntent',
    types: {
      EIP712Domain: fields,
      SignedTakerIntent: parseFields(
        'uint8 version,uint64 evmChainId,address taker,uint64 epoch,' +
          'uint64 rfqId,uint64 takerNonceTimeWindowMs,string marketId,' +
          'uint32 subaccountNonce,uint64 laneVersion,uint64 deadlineMs,' +
          'uint8 direction,string quantity,string margin,string worstPrice,' +
          'string minTotalFillQuantity,uint8 triggerKind,string triggerPrice,' +
          'uint8 unfilledActionKind,string unfilledActionPrice,string cid,' +
          'address allowedRelayer',
      ),
    },
    message: {
      version: INTENT_VERSION,
      evmChainId: target.evmChainId,
      taker: injectiveToEth(intent.taker),
      epoch: intent.epoch,
      rfqId: intent.rfqId,
      takerNonceTimeWindowMs: TAKER_NONCE_WINDOW_MS,
      marketId: intent.marketId,
      subaccountNonce: intent.subaccountNonce,
      laneVersion: intent.laneVersion,
      deadlineMs: intent.deadlineMs,
      direction: DIRECTIONS[intent.direction],
      quantity: intent.quantity,
      margin: NO_MARGIN,
      worstPrice: intent.worstPrice,
      minTotalFillQuantity: intent.minFillQuantity,
      triggerKind: TRIGGER_KINDS[intent.triggerKind],
      triggerPrice: intent.triggerPrice,
      unfilledActionKind: NO_ACTION,
      unfilledActionPrice: '0',
      cid: intent.cid ?? '',
      allowedRelayer: ANY_RELAYER,
    },
  }
}

export const buildSignedRequestTypedData = (
  request: SignedRfqRequest,
  target: RfqDomain,
): TypedData => {
  const { fields, domain } = buildDomain(target)

  return {
    domain,
    primaryType: 'SignedRfqRequest',
    types: {
      EIP712Domain: fields,
      SignedRfqRequest: parseFields(
        'uint8 schemaVersion,uint64 evmChainId,address taker,' +
          'bytes32 requestId,uint64 createdAtMs,uint64 deadlineMs,' +
          'string marketId,uint32 subaccountNonce,uint8 direction,' +
          'string quantity,string margin,string worstPrice,' +
          'string minTotalFillQuantity,string cid,address allowedRelayer,' +
          'string maxFeeRate,string maxTotalTakerFunds',
      ),
    },
    message: {
      schemaVersion: SIGNED_REQUEST_VERSION,
      evmChainId: target.evmChainId,
      taker: injectiveToEth(request.taker),
      requestId: bytesToHex(request.requestId),
      createdAtMs: request.createdAtMs,
      deadlineMs: request.deadlineMs,
      marketId: request.marketId,
      subaccountNonce: request.subaccountNonce,
      direction: DIRECTIONS[request.direction],
      quantity: request.quantity,
      margin: request.margin,
      worstPrice: request.worstPrice,
      minTotalFillQuantity: request.minFillQuantity,
      cid: request.cid ?? '',
      allowedRelayer: injectiveToEth(request.allowedRelayer),
      maxFeeRate: request.maxFeeRate ?? NO_CAP,
      maxTotalTakerFunds: request.maxTakerFunds ?? NO_CAP,
    },
  }
}

export type StreamChallenge = {
  readonly taker: string
  readonly nonce: string
  readonly expiresAt: bigint
}

/** Its domain names no chain, so that any wallet can sign it. */
export const buildStreamChallengeTypedData = (
  { nonce, taker, expiresAt }: StreamChallenge,
  contract: string,
): TypedData => ({
  primaryType: 'TakerStreamAuthChallenge',
  domain: { ...DOMAIN_NAME, verifyingContract: injectiveToEth(contract) },
  types: {
    EIP712Domain: parseFields(
      'string name,string version,address verifyingContract',
    ),
    TakerStreamAuthChallenge: parseFields(
      'address taker,bytes32 nonce,uint64 expiresAt',
    ),
  },
  message: {
    expiresAt,
    taker: injectiveToEth(taker),
    nonce: `0x${nonce.replace(/^0x/, '')}`,
  },
})
