import { secp256k1 } from '@noble/curves/secp256k1'
import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { testnet } from '../types/index.js'
import { MAKER, RFQ_CONTRACT } from './testing.js'
import { HEIGHT, MSG_EXEC, EXECUTE_COMPAT } from '../client/fakeNode.js'
import {
  buildSignDoc,
  hashTypedData,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import type { RpcHandlers } from '../client/testing.js'

const toKey = (privateKey: string) => {
  const pubKey = secp256k1.getPublicKey(privateKey, true)

  return { privateKey, pubKey, address: pubKeyToInjectiveAddress(pubKey) }
}

export const FEE_PAYER = toKey('05'.repeat(32))
export const OTHER_PAYER = toKey('06'.repeat(32))
export const PAYER_ACCOUNT_NUMBER = 90n

const DIRECT = { sum: { oneofKind: 'single', single: { mode: 1 } } } as const

type Key = ReturnType<typeof toKey>

export type Draft = {
  taker: `inj1${string}`
  contract: string
  funds: string
  call: Record<string, any>
  grantee: string
  gas: bigint
  memo: string
  chainId: string
  timeoutHeight: bigint
  accountNumber: bigint
  sequence: bigint
  pubKey: Uint8Array
  payer: Key
  payerSequence: bigint
  feePayer?: string
  granter: string
  extraMsg: boolean
  nonCriticalExtension: boolean
}

type TypedDataJson = {
  types: Record<string, { name: string; type: string }[]>
  primaryType: string
  domain: Record<string, unknown>
  message: Record<string, any>
}

export type GatewaySettings = {
  readonly tamper?: (draft: Draft) => void
  readonly tamperTypedData?: (typedData: TypedDataJson) => void
  readonly tamperResponse?: (response: Record<string, any>) => void
}

const toHex = (bytes: Uint8Array): string =>
  `0x${Buffer.from(bytes).toString('hex')}`

const sign = (digest: Uint8Array, { privateKey }: Key): Uint8Array => {
  const signature = secp256k1.sign(digest, privateKey)

  // Like go-ethereum, with 0 or 1 as `v`.
  return new Uint8Array([...signature.toCompactRawBytes(), signature.recovery])
}

const toPubKeyAny = (key: Uint8Array) => ({
  typeUrl: '/injective.crypto.v1beta1.ethsecp256k1.PubKey',
  value: PubKey.toBinary({ key }),
})

export const createGateway = ({
  tamper,
  tamperResponse,
  tamperTypedData,
}: GatewaySettings = {}) => {
  const requests: any[] = []
  let rfqId = 1_798_000_000_000

  const createDraft = (request: any, signer: Partial<Draft>): Draft => {
    const { cid, margin, quantity, marketId, direction } = request
    const { limit, market } = request.unfilledAction ?? {}
    const draft: Draft = {
      funds: '',
      granter: '',
      grantee: '',
      gas: 2_500_000n,
      extraMsg: false,
      nonCriticalExtension: false,
      payer: FEE_PAYER,
      payerSequence: request.feePayerAccountSequence || 40n,
      contract: RFQ_CONTRACT,
      taker: request.takerAddress,
      memo: request.txBodyMemo,
      chainId: testnet.chainId,
      timeoutHeight: HEIGHT + 120n,
      sequence: 0n,
      accountNumber: 0n,
      pubKey: new Uint8Array(),
      call: {
        accept_quote: {
          rfq_id: ++rfqId,
          market_id: marketId,
          direction,
          margin,
          quantity,
          worst_price: request.worstPrice,
          quotes: [
            {
              maker: MAKER,
              margin: '50',
              quantity: '10',
              price: '25',
              expiry: { ts: 1_798_000_005_000 },
              signature: 'q83v',
            },
          ],
          ...(limit && { unfilled_action: { limit: { price: limit.price } } }),
          ...(market && { unfilled_action: { market: {} } }),
          // The server leaves out what the request left out.
          ...(request.subaccountNonce && {
            subaccount_nonce: request.subaccountNonce,
          }),
          ...(cid && { cid }),
        },
      },
      ...signer,
    }

    tamper?.(draft)

    return draft
  }

  const toMsg = ({ call, taker, funds, contract }: Draft) => ({
    sender: taker,
    contract,
    msg: JSON.stringify(call),
    funds,
  })

  const encodeMsg = (draft: Draft) => {
    const msg = {
      typeUrl: EXECUTE_COMPAT,
      value: MsgExecuteContractCompat.toBinary(toMsg(draft)),
    }

    return draft.grantee
      ? {
          typeUrl: MSG_EXEC,
          value: MsgExec.toBinary({ grantee: draft.grantee, msgs: [msg] }),
        }
      : msg
  }

  const respond = (draft: Draft, response: Record<string, any>) => {
    const full = {
      feePayer: draft.feePayer ?? draft.payer.address,
      rfqId: BigInt(draft.call.accept_quote?.rfq_id ?? 0),
      ...response,
    }

    tamperResponse?.(full)

    return full
  }

  const prepareTx = (draft: Draft) => {
    const msg = encodeMsg(draft)
    const bodyBytes = TxBody.toBinary(
      TxBody.create({
        memo: draft.memo,
        timeoutHeight: draft.timeoutHeight,
        messages: draft.extraMsg ? [msg, msg] : [msg],
        nonCriticalExtensionOptions: draft.nonCriticalExtension ? [msg] : [],
      }),
    )
    const authInfoBytes = AuthInfo.toBinary(
      AuthInfo.create({
        signerInfos: [
          {
            modeInfo: DIRECT,
            sequence: draft.sequence,
            publicKey: toPubKeyAny(draft.pubKey),
          },
          {
            modeInfo: DIRECT,
            sequence: draft.payerSequence,
            publicKey: toPubKeyAny(draft.payer.pubKey),
          },
        ],
        fee: {
          granter: draft.granter,
          gasLimit: draft.gas,
          payer: draft.payer.address,
          amount: [{ denom: 'inj', amount: '400000000000000' }],
        },
      }),
    )
    const signature = sign(
      computeDirectSignDigest(
        buildSignDoc({
          bodyBytes,
          authInfoBytes,
          chainId: draft.chainId,
          accountNumber: PAYER_ACCOUNT_NUMBER,
        }),
      ),
      draft.payer,
    )

    return respond(draft, {
      feePayerSig: toHex(signature),
      feePayerAccountNumber: PAYER_ACCOUNT_NUMBER,
      feePayerAccountSequence: draft.payerSequence,
      tx: TxRaw.toBinary({
        bodyBytes,
        authInfoBytes,
        signatures: [new Uint8Array(), signature],
      }),
    })
  }

  const handlers: RpcHandlers = {
    Prepare: ({ request }) => {
      requests.push(request)

      return prepareTx(
        createDraft(request, {
          sequence: request.takerAccountSequence,
          accountNumber: request.takerAccountNumber,
          pubKey: Buffer.from(request.takerPubKey.slice(2), 'hex'),
        }),
      )
    },
    PrepareAutoSign: ({ request }) => {
      requests.push(request)

      return prepareTx(
        createDraft(request, {
          grantee: request.autosignAddress,
          sequence: request.autosignAccountSequence,
          accountNumber: request.autosignAccountNumber,
          pubKey: Buffer.from(request.autosignPubKey.slice(2), 'hex'),
        }),
      )
    },
    PrepareEip712: ({ request }) => {
      requests.push(request)

      const draft = createDraft(request, {
        sequence: request.takerAccountSequence,
        accountNumber: request.takerAccountNumber,
      })
      const msg = toMsg(draft)
      const { funds, ...aminoMsg } = msg
      const encoded = {
        typeUrl: EXECUTE_COMPAT,
        value: new Uint8Array(),
        toProtoJson: () => msg,
        toAmino: () => ({
          type: 'wasmx/MsgExecuteContractCompat',
          value: funds ? msg : aminoMsg,
        }),
      }
      const build =
        request.eip712Wrapper === 'v1'
          ? buildEip712V1TypedData
          : buildEip712V2TypedData
      const typedData: TypedDataJson = JSON.parse(
        JSON.stringify(
          build({
            ...draft,
            typedDataChainId: Number(request.ethChainId),
            msgs: draft.extraMsg ? [encoded, encoded] : [encoded],
            fee: {
              gas: draft.gas,
              payer: draft.payer.address,
              amount: [{ denom: 'inj', amount: '400000000000000' }],
            },
          }),
        ),
      )

      // Go writes it in hex.
      typedData.domain.chainId = `0x${request.ethChainId.toString(16)}`
      tamperTypedData?.(typedData)

      return respond(draft, {
        data: JSON.stringify(typedData),
        feePayerSig: toHex(sign(hashTypedData(typedData as any), draft.payer)),
      })
    },
  }

  return { requests, handlers }
}
