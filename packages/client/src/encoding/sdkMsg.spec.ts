import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { ValidationError } from '../errors/index.js'
import { encodeProtoMsg } from './encodeProtoMsg.js'
import { prepareExec } from '../actions/authz/index.js'
import { catchError, createTestChain } from '../actions/testing.js'
import {
  isSdkMsg,
  fromSdkMsg,
  buildTxBody,
  hashTypedData,
  buildStdSignDoc,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
} from './index.js'
import type { EncodedMsg, SdkMsgLike } from '../types/index.js'

const TYPE_URL = '/injective.exchange.v1beta1.MsgOrder'
const AMINO_TYPE = 'exchange/MsgOrder'
const SENDER = 'inj1c7dw0n966jy05eryyzf6uz77gx8vyu2pm3dxk2'
const VALUE = new Uint8Array([1, 2, 3])

const TX = {
  chainId: 'injective-1',
  accountNumber: 1n,
  sequence: 2n,
  fee: { gas: 3n, amount: [{ denom: 'inj', amount: '4' }] },
}
const EIP712_TX = { ...TX, typedDataChainId: 1 }

/** Like the messages of `sdk-ts`: its methods rely on `this`. */
class OrderMsg {
  constructor(readonly price = '1.5') {}

  toBinary() {
    return VALUE
  }

  toDirectSign() {
    return { type: TYPE_URL, message: {} }
  }

  toAmino() {
    return this.toFields(this.price)
  }

  toEip712() {
    return this.toFields('1500000')
  }

  toEip712V2(): Record<string, unknown> {
    return {
      '@type': TYPE_URL,
      sender: SENDER,
      order: { price: '1.500000000000000000', order_type: 'BUY' },
    }
  }

  toEip712Types() {
    return new Map([
      [
        'TypeOrder',
        [
          { name: 'price', type: 'string' },
          { name: 'order_type', type: 'int32' },
        ],
      ],
      [
        'MsgValue',
        [
          { name: 'sender', type: 'string' },
          { name: 'order', type: 'TypeOrder' },
        ],
      ],
    ])
  }

  private toFields(price: string) {
    return {
      type: AMINO_TYPE,
      value: { sender: SENDER, order: { price, order_type: 1 } },
    }
  }
}

class V2OnlyMsg extends OrderMsg {
  static readonly eip712V1Supported: boolean = false
}

const createSdkMsg = (change: Partial<SdkMsgLike> = {}): SdkMsgLike => ({
  toBinary: () => VALUE,
  toDirectSign: () => ({ type: TYPE_URL, message: {} }),
  ...change,
})

const encodeSend = (): EncodedMsg =>
  encodeProtoMsg({
    type: MsgSend,
    eip712V1FieldTypes: {},
    aminoType: 'cosmos-sdk/MsgSend',
    message: {
      toAddress: SENDER,
      fromAddress: SENDER,
      amount: [{ denom: 'inj', amount: '1' }],
    },
  })

describe('isSdkMsg', () => {
  it.each<[string, unknown, boolean]>([
    ['an instance', new OrderMsg(), true],
    ['one with only what is required', createSdkMsg(), true],
    ['an encoded message', encodeSend(), false],
    ['a protobuf type', MsgSend, false],
    ['nothing', undefined, false],
    ['null', null, false],
    ['a text', TYPE_URL, false],
  ])('tells %s', (_name, value, expected) => {
    expect(isSdkMsg(value)).toBe(expected)
  })
})

describe('fromSdkMsg', () => {
  it('takes classes that return interfaces, like the generated ones', () => {
    // A class has no index signature either.
    type Fields = InstanceType<typeof OrderMsg>

    expectTypeOf<{
      toBinary(): Uint8Array
      toAmino(): { type: string; value: Fields }
      toWeb3Gw(): Fields
      toEip712V2(): Fields
      toDirectSign(): { type: string; message: Fields }
    }>().toExtend<SdkMsgLike>()
  })

  it('takes over what is signed directly', () => {
    const msg = fromSdkMsg(new OrderMsg())

    expect(msg).toMatchObject({ typeUrl: TYPE_URL, value: VALUE })
    expect(buildTxBody({ msgs: [msg] })).toEqual(
      buildTxBody({ msgs: [{ typeUrl: TYPE_URL, value: VALUE }] }),
    )
  })

  it('signs the Amino values with Amino, and those of V1 with V1', () => {
    const msgs = [fromSdkMsg(new OrderMsg())]
    const typedData = buildEip712V1TypedData({ ...EIP712_TX, msgs })

    expect(buildStdSignDoc({ ...TX, msgs }).msgs).toEqual([
      {
        type: AMINO_TYPE,
        value: { sender: SENDER, order: { price: '1.5', order_type: 1 } },
      },
    ])
    expect(typedData.message.msgs).toEqual([
      {
        type: AMINO_TYPE,
        value: { sender: SENDER, order: { price: '1500000', order_type: 1 } },
      },
    ])
  })

  it('signs V1 with the types that the message declares', () => {
    const msgs = [fromSdkMsg(new OrderMsg()), fromSdkMsg(new OrderMsg('2'))]
    const typedData = buildEip712V1TypedData({ ...EIP712_TX, msgs })

    expect(typedData.types.TypeOrder).toEqual([
      { name: 'price', type: 'string' },
      { name: 'order_type', type: 'int32' },
    ])
    expect(hashTypedData(typedData)).toHaveLength(32)
  })

  it('infers the V1 types of a message that declares none', () => {
    const { toAmino } = encodeSend()
    const msgs = [fromSdkMsg(createSdkMsg({ toAmino })), encodeSend()]

    expect(
      buildEip712V1TypedData({ ...EIP712_TX, msgs }).types.TypeAmount,
    ).toEqual([
      { name: 'denom', type: 'string' },
      { name: 'amount', type: 'string' },
    ])
  })

  it('signs the V2 values with V2', () => {
    const msgs = [fromSdkMsg(new OrderMsg())]

    expect(buildEip712V2TypedData({ ...EIP712_TX, msgs }).message.msgs).toBe(
      JSON.stringify([new OrderMsg().toEip712V2()]),
    )
  })

  it.each<[string, Partial<SdkMsgLike>, Record<string, unknown>]>([
    [
      'toEip712V2',
      {
        toEip712V2: () => ({ a: 'v2' }),
        toWeb3Gw: () => ({ a: 'gw' }),
        toWeb3: () => ({ a: 'web3' }),
      },
      { a: 'v2' },
    ],
    [
      'toWeb3Gw',
      { toWeb3Gw: () => ({ a: 'gw' }), toWeb3: () => ({ a: 'web3' }) },
      { a: 'gw' },
    ],
    ['toWeb3', { toWeb3: () => ({ a: 'web3' }) }, { a: 'web3' }],
  ])('writes proto JSON with %s, and its type', (_name, change, json) => {
    expect(fromSdkMsg(createSdkMsg(change)).toProtoJson!()).toEqual({
      '@type': TYPE_URL,
      ...json,
    })
  })

  it('refuses V1 for a message that only supports V2', () => {
    const msg = fromSdkMsg(new V2OnlyMsg())

    expect(msg.eip712V1UnsupportedReason).toEqual(expect.any(String))
    expect(() => buildEip712V1TypedData({ ...EIP712_TX, msgs: [msg] })).toThrow(
      ValidationError,
    )
    expect(() =>
      buildEip712V2TypedData({ ...EIP712_TX, msgs: [msg] }),
    ).not.toThrow()
    expect(fromSdkMsg(new OrderMsg())).not.toHaveProperty(
      'eip712V1UnsupportedReason',
    )
  })

  it('has no encoding that the message lacks', () => {
    expect(fromSdkMsg(createSdkMsg())).toEqual({
      typeUrl: TYPE_URL,
      value: VALUE,
    })
  })

  it('only encodes for a way of signing that is used', () => {
    const fail = vi.fn((): never => {
      throw new Error('Only GenericAuthorization is supported')
    })
    const msg = fromSdkMsg(
      createSdkMsg({
        toAmino: fail,
        toWeb3Gw: fail,
        toEip712: fail,
        toEip712V2: fail,
        toEip712Types: fail,
      }),
    )

    expect(() => buildTxBody({ msgs: [msg] })).not.toThrow()
    expect(fail).not.toHaveBeenCalled()
  })

  it.each([
    ['toAmino', 'toAmino'],
    ['toEip712', 'toEip712'],
    ['toEip712V2', 'toProtoJson'],
    ['toEip712Types', 'toEip712Types'],
  ] as const)('wraps what %s throws', async (method, encoder) => {
    const cause = new Error('Not supported')
    const msg = fromSdkMsg(
      createSdkMsg({
        [method]: () => {
          throw cause
        },
      }),
    )
    const error = await catchError(() => msg[encoder]!())

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ cause })
    expect(String(error)).toContain('Not supported')
  })

  it.each([
    ['toAmino', 'toAmino', { type: AMINO_TYPE }],
    ['toAmino', 'toAmino', { type: '', value: {} }],
    ['toEip712', 'toEip712', undefined],
    ['toEip712V2', 'toProtoJson', '{}'],
    ['toEip712Types', 'toEip712Types', {}],
  ] as const)(
    'rejects what %s returns as %s: %j',
    (method, encoder, result) => {
      const msg = fromSdkMsg(createSdkMsg({ [method]: () => result as never }))

      expect(() => msg[encoder]!()).toThrow(ValidationError)
    },
  )

  it.each<[string, unknown]>([
    ['no message', undefined],
    ['an encoded message', encodeSend()],
    ['no type', createSdkMsg({ toDirectSign: () => ({}) as never })],
    [
      'a type without slash',
      createSdkMsg({ toDirectSign: () => ({ type: 'a.B', message: {} }) }),
    ],
    ['no bytes', createSdkMsg({ toBinary: () => [1] as never })],
  ])('rejects %s', (_name, msg) => {
    expect(() => fromSdkMsg(msg as SdkMsgLike)).toThrow(ValidationError)
  })

  it('wraps what fails while the message is encoded', async () => {
    const cause = new Error('Please provide at least one exec argument')
    const error = await catchError(() =>
      fromSdkMsg(
        createSdkMsg({
          toBinary: () => {
            throw cause
          },
        }),
      ),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ cause })
  })

  it('can be nested in a MsgExec, for every way of signing', async () => {
    const { reader } = createTestChain()
    const order = new OrderMsg()
    const msg = await prepareExec(reader, {
      grantee: SENDER,
      msgs: fromSdkMsg(order),
    })
    const typedData = buildEip712V1TypedData({ ...EIP712_TX, msgs: [msg] })

    expect(msg.toAmino!().value.msgs).toEqual([order.toAmino()])
    expect(msg.toProtoJson!().msgs).toEqual([order.toEip712V2()])
    expect(typedData.message.msgs).toEqual([
      {
        type: 'cosmos-sdk/MsgExec',
        value: { grantee: SENDER, msgs: [order.toEip712()] },
      },
    ])
    expect(typedData.types).toMatchObject({
      MsgValue: [
        { name: 'grantee', type: 'string' },
        { name: 'msgs', type: 'TypeMsgs[]' },
      ],
      TypeMsgs: [
        { name: 'type', type: 'string' },
        { name: 'value', type: 'TypeMsgsValue' },
      ],
      TypeMsgsValue: [
        { name: 'sender', type: 'string' },
        { name: 'order', type: 'TypeMsgsValueOrder' },
      ],
      TypeMsgsValueOrder: [
        { name: 'price', type: 'string' },
        { name: 'order_type', type: 'int32' },
      ],
    })
    expect(hashTypedData(typedData)).toHaveLength(32)
  })
})
