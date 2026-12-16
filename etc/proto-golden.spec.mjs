import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { MessageType } from '@protobuf-ts/runtime'
import { RpcError, ServiceType, UnaryCall } from '@protobuf-ts/runtime-rpc'
import { Any } from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import {
  Msg as BankMsg,
  MsgSend,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { QueryClient as BankQueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { MsgCreateSpotLimitOrder } from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { OrderType } from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/order_pb'
import {
  SignDoc,
  TxRaw,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { createTransaction } from '@injectivelabs/sdk-ts/core/tx'
import { MsgSend as SdkMsgSend } from '@injectivelabs/sdk-ts/core/modules'

const FROM = 'inj1hkhdaj2a2clmq5jq6mspsggqs32vynpk228q3r'
const TO = 'inj1cml96vmptgw99syqrrz8az79xer2pcgp0a885r'
const PUB_KEY = 'Anm+Zn753LusVaBilc6HCwcCm/zbLc4o2VnygVsW+BeY'

const hex = (bytes) => Buffer.from(bytes).toString('hex')
const fromHex = (text) => new Uint8Array(Buffer.from(text, 'hex'))

const reflect = (type) =>
  JSON.parse(
    JSON.stringify({
      typeName: type.typeName,
      fields: type.fields,
      options: type.options,
    }),
  )

const msgSend = MsgSend.create({
  fromAddress: FROM,
  toAddress: TO,
  amount: [{ denom: 'inj', amount: '1000000000000000000' }],
})

const spotOrder = MsgCreateSpotLimitOrder.create({
  sender: FROM,
  order: {
    marketId:
      '0x0611780ba69656949525013d947713300f56c37b6175e02f26bffa495c3208fe',
    orderInfo: {
      subaccountId:
        '0xbdaedec95d563fb05240d6e01821008454c24c36000000000000000000000000',
      feeRecipient: FROM,
      price: '12500000000000000000',
      quantity: '1000000000000000000000',
      cid: 'golden-1',
    },
    orderType: OrderType.BUY,
    triggerPrice: '',
    expirationBlock: 123456n,
  },
})

describe('proto golden bytes', () => {
  it('bank MsgSend', () => {
    expect(hex(MsgSend.toBinary(msgSend))).toMatchSnapshot()
  })

  it('authz MsgExec with an Any-wrapped MsgSend', () => {
    const exec = MsgExec.create({
      grantee: TO,
      msgs: [Any.pack(msgSend, MsgSend)],
    })

    expect(hex(MsgExec.toBinary(exec))).toMatchSnapshot()
  })

  it('exchange v2 MsgCreateSpotLimitOrder', () => {
    expect(hex(MsgCreateSpotLimitOrder.toBinary(spotOrder))).toMatchSnapshot()
  })

  it('TxRaw and SignDoc built through sdk-ts', () => {
    const message = SdkMsgSend.fromJSON({
      srcInjectiveAddress: FROM,
      dstInjectiveAddress: TO,
      amount: { denom: 'inj', amount: '1000000000000000000' },
    })
    const { txRaw, signDoc, bodyBytes, authInfoBytes } = createTransaction({
      message,
      memo: 'golden',
      pubKey: PUB_KEY,
      sequence: 7,
      accountNumber: 42,
      chainId: 'injective-1',
      timeoutHeight: 1000,
    })

    expect({
      txRaw: hex(TxRaw.toBinary(txRaw)),
      signDoc: hex(SignDoc.toBinary(signDoc)),
      bodyBytes: hex(bodyBytes),
      authInfoBytes: hex(authInfoBytes),
    }).toMatchSnapshot()
  })

  it('bank Query.Balance through the generated client', async () => {
    const requests = []
    const transport = {
      mergeOptions: (options) => options ?? {},
      unary(method, input) {
        requests.push({
          method: `${method.service.typeName}/${method.name}`,
          bytes: hex(method.I.toBinary(input)),
        })

        const response = method.O.fromBinary(
          fromHex('0a0b0a03696e6a120431303030'),
        )

        return new UnaryCall(
          method,
          {},
          input,
          Promise.resolve({}),
          Promise.resolve(response),
          Promise.resolve({ code: 'OK', detail: '' }),
          Promise.resolve({}),
        )
      },
    }
    const client = new BankQueryClient(transport)
    const { response } = await client.balance({ address: FROM, denom: 'inj' })

    expect({ requests, response }).toMatchSnapshot()
  })
})

describe('proto runtime', () => {
  it('uses a single @protobuf-ts runtime', () => {
    const require = createRequire(import.meta.url)
    const transportRequire = createRequire(
      require.resolve('@protobuf-ts/grpcweb-transport'),
    )

    expect(MsgSend).toBeInstanceOf(MessageType)
    expect(BankMsg).toBeInstanceOf(ServiceType)
    expect(transportRequire('@protobuf-ts/runtime-rpc').RpcError).toBe(RpcError)
  })
})

describe('proto reflection metadata', () => {
  it.each([
    ['MsgSend', MsgSend],
    ['MsgExec', MsgExec],
    ['MsgCreateSpotLimitOrder', MsgCreateSpotLimitOrder],
  ])('%s typeName, fields and options', (_name, type) => {
    expect(reflect(type)).toMatchSnapshot()
  })
})
