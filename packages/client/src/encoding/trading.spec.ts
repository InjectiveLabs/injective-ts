import { it, expect, describe } from 'vitest'
import * as Generated from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import {
  OrderType as GeneratedOrderType,
  SpotOrder as GeneratedSpotOrder,
  DerivativeOrder as GeneratedDerivativeOrder,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/order_pb'
import { stringifyGoJson } from './json.js'
import { ethToInjective } from './address.js'
import { serializeStdSignDoc } from './amino.js'
import { hashTypedData, buildEip712V1TypedData } from './eip712.js'
import {
  ChainError,
  ValidationError,
  GrpcTransportError,
} from '../errors/index.js'
import {
  isSubaccountId,
  getSubaccountId,
  getSubaccountNonce,
  getSubaccountOwner,
  isDefaultSubaccountId,
  assertSubaccountOwnedBy,
} from './subaccount.js'
import {
  OrderType,
  toV2DecWire,
  roundUpToTick,
  roundDownToTick,
  toV2DecProtoJson,
  chainQuoteToHuman,
  assertTickMultiple,
  shiftDecimalString,
  spotChainPriceToHuman,
  isTickSizeMismatchError,
  spotChainQuantityToHuman,
  calculateDerivativeMargin,
  derivativeChainPriceToHuman,
} from './trading.js'
import {
  encodeDeposit,
  encodeWithdraw,
  encodeCancelSpotOrder,
  encodeExternalTransfer,
  encodeBatchUpdateOrders,
  encodeSubaccountTransfer,
  encodeCreateSpotLimitOrder,
  encodeCreateSpotMarketOrder,
  encodeCancelDerivativeOrder,
  encodeIncreasePositionMargin,
  encodeDecreasePositionMargin,
  encodeCreateDerivativeLimitOrder,
  encodeCreateDerivativeMarketOrder,
} from './exchange-messages.js'
import type { EncodedMsg } from '../types/index.js'

const SENDER = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const ETH_SENDER = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'
const OTHER = ethToInjective(`0x${'11'.repeat(20)}`)

const OWNER_HEX = '0x1a642f0e3c3af545e7acbd38b07251b3990914f1'
const DEFAULT_SUBACCOUNT = `${OWNER_HEX}${'0'.repeat(24)}`
const SUBACCOUNT = `${OWNER_HEX}${'1'.padStart(24, '0')}`
const SUBACCOUNT_2 = `${OWNER_HEX}${'2'.padStart(24, '0')}`

const MARKET = `0x${'ab'.repeat(32)}`
const MARKET_2 = `0x${'cd'.repeat(32)}`
const ORDER_HASH = `0x${'12'.repeat(32)}`

const AMOUNT = {
  denom: 'peggy0xdAC17F958D2ee523a2206206994597C13D831ec7',
  amount: '1500000',
}

describe('subaccounts', () => {
  it.each([
    [undefined, DEFAULT_SUBACCOUNT],
    [0, DEFAULT_SUBACCOUNT],
    [1, SUBACCOUNT],
    [255, `${OWNER_HEX}0000000000000000000000ff`],
    [0xffffffff, `${OWNER_HEX}0000000000000000ffffffff`],
  ])('builds the id of nonce %s from both address forms', (nonce, expected) => {
    expect(getSubaccountId(SENDER, nonce)).toBe(expected)
    expect(getSubaccountId(ETH_SENDER, nonce)).toBe(expected)
    expect(expected).toHaveLength(66)
  })

  it.each([-1, 1.5, NaN, Infinity, 2 ** 32])('rejects nonce %s', (nonce) => {
    expect(() => getSubaccountId(SENDER, nonce)).toThrow(ValidationError)
  })

  it('rejects an invalid address', () => {
    expect(() => getSubaccountId('inj1nope')).toThrow(ValidationError)
  })

  it('recognizes ids', () => {
    expect(isSubaccountId(SUBACCOUNT)).toBe(true)
    expect(isSubaccountId(SUBACCOUNT.toUpperCase())).toBe(true)
    expect(isSubaccountId(SUBACCOUNT.slice(2))).toBe(false)
    expect(isSubaccountId(`${SUBACCOUNT}0`)).toBe(false)
    expect(isSubaccountId(ETH_SENDER)).toBe(false)
  })

  it('recognizes the default subaccount', () => {
    expect(isDefaultSubaccountId(DEFAULT_SUBACCOUNT)).toBe(true)
    expect(isDefaultSubaccountId(SUBACCOUNT)).toBe(false)
    expect(isDefaultSubaccountId('0'.repeat(24))).toBe(false)
  })

  it('reads the owner and the nonce', () => {
    expect(getSubaccountOwner(SUBACCOUNT)).toBe(SENDER)
    expect(getSubaccountNonce(SUBACCOUNT)).toBe(1n)
    expect(getSubaccountNonce(`${OWNER_HEX}${'f'.repeat(24)}`)).toBe(
      2n ** 96n - 1n,
    )
  })

  it('reads the owner of an id in mixed case without a checksum', () => {
    const mixed = `0x1A642f0e3c3af545e7acbd38b07251b3990914f1${'0'.repeat(24)}`

    expect(getSubaccountOwner(mixed)).toBe(SENDER)
  })

  it('rejects a malformed id', () => {
    expect(() => getSubaccountOwner('0x12')).toThrow(ValidationError)
    expect(() => getSubaccountNonce('0x12')).toThrow(ValidationError)
  })

  it('checks the owner', () => {
    expect(() => assertSubaccountOwnedBy(SUBACCOUNT, SENDER)).not.toThrow()
    expect(() => assertSubaccountOwnedBy(SUBACCOUNT, ETH_SENDER)).not.toThrow()
    expect(() => assertSubaccountOwnedBy(SUBACCOUNT, OTHER)).toThrow(
      ValidationError,
    )
    expect(() => assertSubaccountOwnedBy('0x12', SENDER)).toThrow(
      ValidationError,
    )
  })
})

describe('order types', () => {
  it('matches the chain enum values', () => {
    expect(OrderType).toEqual({
      buy: GeneratedOrderType.BUY,
      sell: GeneratedOrderType.SELL,
      stopBuy: GeneratedOrderType.STOP_BUY,
      stopSell: GeneratedOrderType.STOP_SELL,
      takeBuy: GeneratedOrderType.TAKE_BUY,
      takeSell: GeneratedOrderType.TAKE_SELL,
      buyPostOnly: GeneratedOrderType.BUY_PO,
      sellPostOnly: GeneratedOrderType.SELL_PO,
      buyAtomic: GeneratedOrderType.BUY_ATOMIC,
      sellAtomic: GeneratedOrderType.SELL_ATOMIC,
    })

    expect(Object.values(OrderType)).toEqual(
      Object.values(GeneratedOrderType).filter(
        (type): type is number => typeof type === 'number' && type !== 0,
      ),
    )
  })
})

describe('Dec encoding', () => {
  it.each([
    ['25.5', '25500000000000000000', '25.500000000000000000'],
    ['0', '0', '0.000000000000000000'],
    ['0.000000000000000001', '1', '0.000000000000000001'],
    ['-1.5', '-1500000000000000000', '-1.500000000000000000'],
    ['-0.5', '-500000000000000000', '-0.500000000000000000'],
    [
      '123456789012345678901234567890.123456789012345678',
      '123456789012345678901234567890123456789012345678',
      '123456789012345678901234567890.123456789012345678',
    ],
  ])('encodes %s', (human, wire, protoJson) => {
    expect(toV2DecWire(human)).toBe(wire)
    expect(toV2DecProtoJson(wire)).toBe(protoJson)
  })

  it('rejects what a Dec can not hold', () => {
    expect(() => toV2DecWire('0.0000000000000000001')).toThrow(ValidationError)
    expect(() => toV2DecWire('1e18')).toThrow(ValidationError)
    expect(() => toV2DecProtoJson('1.5')).toThrow(ValidationError)
    expect(() => toV2DecProtoJson('')).toThrow(ValidationError)
  })
})

describe('chain units', () => {
  it.each([
    ['1.25', 0, '1.25'],
    ['1.25', 1, '12.5'],
    ['1.25', 2, '125'],
    ['1.25', 5, '125000'],
    ['1.25', -1, '0.125'],
    ['1.25', -3, '0.00125'],
    ['1500000', -6, '1.5'],
    ['0.00125', 2, '0.125'],
    ['0.00125', 8, '125000'],
    ['-1.25', -1, '-0.125'],
    ['0', 18, '0'],
    ['0.000', -18, '0'],
    ['100', -2, '1'],
    ['123456789012345678901234567890', -18, '123456789012.34567890123456789'],
  ])('shifts %s by %s', (value, shift, expected) => {
    expect(shiftDecimalString(value, shift)).toBe(expected)
  })

  it('rejects an invalid shift or value', () => {
    expect(() => shiftDecimalString('1', 0.5)).toThrow(ValidationError)
    expect(() => shiftDecimalString('abc', 1)).toThrow(ValidationError)
  })

  it.each([
    ['0.0000000000255', 18, 6, '25.5'],
    ['1.0005', 6, 6, '1.0005'],
    ['2500000', 6, 8, '25000'],
  ])('converts the spot price %s (%s/%s)', (price, base, quote, expected) => {
    expect(spotChainPriceToHuman(price, base, quote)).toBe(expected)
  })

  it('converts quantities, derivative prices and quote amounts', () => {
    expect(spotChainQuantityToHuman('1000000000000000', 18)).toBe('0.001')
    expect(spotChainQuantityToHuman('7', 0)).toBe('7')
    expect(derivativeChainPriceToHuman('25500000', 6)).toBe('25.5')
    expect(chainQuoteToHuman('-1500000.5', 6)).toBe('-1.5000005')
  })
})

describe('tick sizes', () => {
  it.each([
    ['25.5678', '0.01', '25.56'],
    ['25.56', '0.01', '25.56'],
    ['1234', '1000', '1000'],
    ['0.7', '0.5', '0.5'],
    ['0.3', '0.1', '0.3'],
    ['1.0000000000000000019', '0.000000000000000001', '1.000000000000000001'],
  ])('rounds %s down to a multiple of %s', (value, tick, expected) => {
    expect(roundDownToTick(value, tick)).toBe(expected)
  })

  it.each([
    ['25.5601', '0.01', '25.57'],
    ['25.56', '0.01', '25.56'],
    ['0.009', '0.01', '0.01'],
    ['1234', '1000', '2000'],
    ['0.3', '0.1', '0.3'],
    ['1.0000000000000000011', '0.000000000000000001', '1.000000000000000002'],
  ])('rounds %s up to a multiple of %s', (value, tick, expected) => {
    expect(roundUpToTick(value, tick)).toBe(expected)
  })

  it.each([
    ['0', '0.01'],
    ['-1', '0.01'],
    ['1', '0'],
  ])('does not round %s up to a multiple of %s', (value, tick) => {
    expect(() => roundUpToTick(value, tick)).toThrow(ValidationError)
  })

  it.each([
    ['0.009', '0.01'],
    ['0', '0.01'],
    ['-1', '0.01'],
    ['1', '0'],
    ['1', '-0.01'],
  ])('does not round %s to a multiple of %s', (value, tick) => {
    expect(() => roundDownToTick(value, tick)).toThrow(ValidationError)
  })

  it('accepts only positive multiples in strict mode', () => {
    expect(() => assertTickMultiple('0.3', '0.1', 'price')).not.toThrow()

    for (const value of ['0.35', '0.05', '0', '-0.1']) {
      expect(() => assertTickMultiple(value, '0.1', 'price')).toThrow(
        expect.objectContaining({
          name: 'ValidationError',
          issues: [expect.objectContaining({ path: 'price' })],
        }),
      )
    }
  })
})

describe('calculateDerivativeMargin', () => {
  it.each([
    ['25.5', '10', '5', '51'],
    ['25.5', '0.001', '1', '0.0255'],
    ['100', '1', '2.5', '40'],
    ['60000.1', '123456789.123', '20', '370370984652.945615'],
  ])('divides %s * %s by %s', (price, quantity, leverage, expected) => {
    expect(calculateDerivativeMargin({ price, quantity, leverage })).toBe(
      expected,
    )
  })

  it('rounds the last digit up', () => {
    expect(
      calculateDerivativeMargin({ price: '10', quantity: '1', leverage: '3' }),
    ).toBe('3.333333333333333334')
  })

  it('is zero for reduce-only orders', () => {
    expect(
      calculateDerivativeMargin({
        price: '25.5',
        quantity: '10',
        leverage: '5',
        reduceOnly: true,
      }),
    ).toBe('0')
  })

  it.each([
    ['0', '1', '1'],
    ['1', '-1', '1'],
    ['1', '1', '0'],
  ])('rejects %s, %s, %s', (price, quantity, leverage) => {
    expect(() =>
      calculateDerivativeMargin({ price, quantity, leverage }),
    ).toThrow(ValidationError)
  })
})

describe('isTickSizeMismatchError', () => {
  const priceLog =
    'price 1.050000000000000000 must be a multiple of the minimum price tick size 0.100000000000000000: invalid price'
  const quantityLog =
    'quantity 1.050000000000000000 must be a multiple of the minimum quantity tick size 0.100000000000000000: invalid quantity'

  it.each([
    [16, priceLog],
    [17, quantityLog],
  ])('recognizes the chain error %s', (code, rawLog) => {
    const options = { code, codespace: 'exchange' }

    expect(isTickSizeMismatchError(new ChainError(rawLog, options))).toBe(true)
    expect(
      isTickSizeMismatchError(new ChainError('Failed', { ...options, rawLog })),
    ).toBe(true)
  })

  it.each([priceLog, quantityLog])('recognizes the simulation: %s', (log) => {
    expect(
      isTickSizeMismatchError(new GrpcTransportError(log, { code: 'UNKNOWN' })),
    ).toBe(true)
  })

  it.each([
    [new ChainError(priceLog, { code: 16, codespace: 'sdk' })],
    [new ChainError(priceLog, { code: 5, codespace: 'exchange' })],
    [new ChainError('invalid price', { code: 16, codespace: 'exchange' })],
    [new GrpcTransportError('insufficient funds')],
    [new Error(priceLog)],
    [undefined],
  ])('ignores %s', (error) => {
    expect(isTickSizeMismatchError(error)).toBe(false)
  })
})

const SPOT_ORDER = {
  marketId: MARKET,
  subaccountId: SUBACCOUNT,
  orderType: OrderType.buy,
  price: '25.5',
  quantity: '0.001',
}
const FULL_SPOT_ORDER = {
  ...SPOT_ORDER,
  orderType: OrderType.sellPostOnly,
  feeRecipient: OTHER,
  cid: 'my-order',
  expirationBlock: 2n ** 60n,
}
const DERIVATIVE_ORDER = { ...SPOT_ORDER, margin: '5.1' }
const STOP_ORDER = {
  ...FULL_SPOT_ORDER,
  orderType: OrderType.stopSell,
  triggerPrice: '24',
  margin: '0',
}
const CANCEL_BY_HASH = {
  marketId: MARKET,
  subaccountId: SUBACCOUNT,
  orderHash: ORDER_HASH,
}
const CANCEL_BY_CID = {
  marketId: MARKET,
  subaccountId: SUBACCOUNT,
  cid: 'my-order',
}
const TRANSFER = {
  sender: SENDER,
  sourceSubaccountId: SUBACCOUNT,
  destinationSubaccountId: SUBACCOUNT_2,
  amount: AMOUNT,
}
const POSITION_MARGIN = {
  sender: SENDER,
  sourceSubaccountId: SUBACCOUNT,
  destinationSubaccountId: SUBACCOUNT_2,
  marketId: MARKET,
  amount: '12.345',
}
const BATCH = {
  sender: SENDER,
  subaccountId: SUBACCOUNT,
  spotMarketIdsToCancelAll: [MARKET_2],
  derivativeMarketIdsToCancelAll: [MARKET_2, MARKET],
  spotOrdersToCancel: [CANCEL_BY_HASH, CANCEL_BY_CID],
  derivativeOrdersToCancel: [CANCEL_BY_CID],
  spotOrdersToCreate: [SPOT_ORDER, FULL_SPOT_ORDER],
  derivativeOrdersToCreate: [DERIVATIVE_ORDER, STOP_ORDER],
  spotMarketOrdersToCreate: [SPOT_ORDER],
  derivativeMarketOrdersToCreate: [DERIVATIVE_ORDER],
}

const PRICE_WIRE = '25500000000000000000'
const QUANTITY_WIRE = '1000000000000000'

const generatedSpotOrder = GeneratedSpotOrder.create({
  marketId: MARKET,
  orderInfo: {
    subaccountId: SUBACCOUNT,
    price: PRICE_WIRE,
    quantity: QUANTITY_WIRE,
  },
  orderType: GeneratedOrderType.BUY,
  triggerPrice: '0',
})
const generatedFullSpotOrder = GeneratedSpotOrder.create({
  marketId: MARKET,
  orderInfo: {
    subaccountId: SUBACCOUNT,
    feeRecipient: OTHER,
    price: PRICE_WIRE,
    quantity: QUANTITY_WIRE,
    cid: 'my-order',
  },
  orderType: GeneratedOrderType.SELL_PO,
  triggerPrice: '0',
  expirationBlock: 2n ** 60n,
})
const generatedDerivativeOrder = GeneratedDerivativeOrder.create({
  ...generatedSpotOrder,
  margin: '5100000000000000000',
})
const generatedStopOrder = GeneratedDerivativeOrder.create({
  ...generatedFullSpotOrder,
  orderType: GeneratedOrderType.STOP_SELL,
  triggerPrice: '24000000000000000000',
  margin: '0',
})
const generatedPositionMargin = {
  ...POSITION_MARGIN,
  amount: '12345000000000000000',
}

type ParityCase = readonly [name: string, msg: EncodedMsg, expected: Uint8Array]

const PARITY_CASES: readonly ParityCase[] = [
  [
    'MsgDeposit',
    encodeDeposit({ sender: SENDER, subaccountId: SUBACCOUNT, amount: AMOUNT }),
    Generated.MsgDeposit.toBinary({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      amount: AMOUNT,
    }),
  ],
  [
    'MsgWithdraw',
    encodeWithdraw({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      amount: AMOUNT,
    }),
    Generated.MsgWithdraw.toBinary({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      amount: AMOUNT,
    }),
  ],
  [
    'MsgSubaccountTransfer',
    encodeSubaccountTransfer(TRANSFER),
    Generated.MsgSubaccountTransfer.toBinary(TRANSFER),
  ],
  [
    'MsgExternalTransfer',
    encodeExternalTransfer(TRANSFER),
    Generated.MsgExternalTransfer.toBinary(TRANSFER),
  ],
  [
    'MsgCreateSpotLimitOrder',
    encodeCreateSpotLimitOrder({ sender: SENDER, order: FULL_SPOT_ORDER }),
    Generated.MsgCreateSpotLimitOrder.toBinary({
      sender: SENDER,
      order: generatedFullSpotOrder,
    }),
  ],
  [
    'MsgCreateSpotMarketOrder',
    encodeCreateSpotMarketOrder({ sender: SENDER, order: SPOT_ORDER }),
    Generated.MsgCreateSpotMarketOrder.toBinary({
      sender: SENDER,
      order: generatedSpotOrder,
    }),
  ],
  [
    'MsgCancelSpotOrder',
    encodeCancelSpotOrder({
      sender: SENDER,
      ...CANCEL_BY_HASH,
      cid: 'my-order',
    }),
    Generated.MsgCancelSpotOrder.toBinary({
      sender: SENDER,
      ...CANCEL_BY_HASH,
      cid: 'my-order',
    }),
  ],
  [
    'MsgCreateDerivativeLimitOrder',
    encodeCreateDerivativeLimitOrder({ sender: SENDER, order: STOP_ORDER }),
    Generated.MsgCreateDerivativeLimitOrder.toBinary({
      sender: SENDER,
      order: generatedStopOrder,
    }),
  ],
  [
    'MsgCreateDerivativeMarketOrder',
    encodeCreateDerivativeMarketOrder({
      sender: SENDER,
      order: DERIVATIVE_ORDER,
    }),
    Generated.MsgCreateDerivativeMarketOrder.toBinary({
      sender: SENDER,
      order: generatedDerivativeOrder,
    }),
  ],
  [
    'MsgCancelDerivativeOrder',
    encodeCancelDerivativeOrder({
      sender: SENDER,
      ...CANCEL_BY_HASH,
      cid: 'my-order',
    }),
    Generated.MsgCancelDerivativeOrder.toBinary({
      sender: SENDER,
      ...CANCEL_BY_HASH,
      cid: 'my-order',
      orderMask: 1,
    }),
  ],
  [
    'MsgIncreasePositionMargin',
    encodeIncreasePositionMargin(POSITION_MARGIN),
    Generated.MsgIncreasePositionMargin.toBinary(generatedPositionMargin),
  ],
  [
    'MsgDecreasePositionMargin',
    encodeDecreasePositionMargin(POSITION_MARGIN),
    Generated.MsgDecreasePositionMargin.toBinary(generatedPositionMargin),
  ],
  [
    'MsgBatchUpdateOrders',
    encodeBatchUpdateOrders(BATCH),
    Generated.MsgBatchUpdateOrders.toBinary(
      Generated.MsgBatchUpdateOrders.create({
        sender: SENDER,
        subaccountId: SUBACCOUNT,
        spotMarketIdsToCancelAll: [MARKET_2],
        derivativeMarketIdsToCancelAll: [MARKET_2, MARKET],
        spotOrdersToCancel: [
          { ...CANCEL_BY_HASH, orderMask: 1 },
          { ...CANCEL_BY_CID, orderMask: 1 },
        ],
        derivativeOrdersToCancel: [{ ...CANCEL_BY_CID, orderMask: 1 }],
        spotOrdersToCreate: [generatedSpotOrder, generatedFullSpotOrder],
        derivativeOrdersToCreate: [
          generatedDerivativeOrder,
          generatedStopOrder,
        ],
        spotMarketOrdersToCreate: [generatedSpotOrder],
        derivativeMarketOrdersToCreate: [generatedDerivativeOrder],
      }),
    ),
  ],
]

const V1_MESSAGES = [
  'MsgDeposit',
  'MsgWithdraw',
  'MsgSubaccountTransfer',
  'MsgExternalTransfer',
  'MsgCancelSpotOrder',
  'MsgCreateSpotLimitOrder',
  'MsgCancelDerivativeOrder',
  'MsgCreateDerivativeLimitOrder',
]

const toV1TypedData = (...msgs: EncodedMsg[]) =>
  buildEip712V1TypedData({
    msgs,
    sequence: 2n,
    accountNumber: 1n,
    timeoutHeight: 9n,
    typedDataChainId: 1,
    chainId: 'injective-1',
    fee: { gas: 200_000n, amount: [{ denom: 'inj', amount: '64' }] },
  })

const hashV1 = (...msgs: EncodedMsg[]): string =>
  Buffer.from(hashTypedData(toV1TypedData(...msgs))).toString('hex')

const toSignedV2 = (msg: EncodedMsg): string =>
  stringifyGoJson(msg.toProtoJson?.())

const toSignedAmino = (msg: EncodedMsg): string => {
  const signDoc = {
    memo: '',
    sequence: '0',
    account_number: '0',
    chain_id: 'injective-1',
    fee: { gas: '0', amount: [] },
    msgs: msg.toAmino ? [msg.toAmino()] : [],
  }
  const { msgs } = JSON.parse(
    new TextDecoder().decode(serializeStdSignDoc(signDoc)),
  ) as typeof signDoc

  return JSON.stringify(msgs[0])
}

describe('exchange messages', () => {
  it.each(PARITY_CASES)(
    'encodes %s like the generated type',
    (name, msg, expected) => {
      expect(msg.typeUrl).toBe(`/injective.exchange.v2.${name}`)
      expect(msg.toAmino?.().type).toBe(`exchange/v2/${name}`)
      expect(expected.length).toBeGreaterThan(0)
      expect(msg.value).toEqual(expected)
    },
  )

  it.each(PARITY_CASES)('tells whether EIP-712 V1 supports %s', (name, msg) => {
    expect(msg.eip712V1UnsupportedReason === undefined).toBe(
      V1_MESSAGES.includes(name),
    )
  })

  it.each(PARITY_CASES)('orders the JSON of %s like the proto', (name, msg) => {
    const { fields } = Generated[name as 'MsgDeposit']
    const names = fields.map((field) => field.name)
    const aminoNames = Object.keys(msg.toAmino?.().value ?? {})

    expect(Object.keys(msg.toProtoJson?.() ?? {})).toEqual(['@type', ...names])
    expect(aminoNames).toEqual(names.filter((key) => aminoNames.includes(key)))
  })
})

// The hashes are the ones that injective-core derives from the same bytes.
describe('EIP-712 V1 of messages with integers', () => {
  const cancel = { sender: SENDER, ...CANCEL_BY_HASH }

  it.each([
    [
      'a spot order',
      '11371e330983252b7f4c88070c079fa163c26f909c9ab1c1f4769c62d6994dd1',
      encodeCreateSpotLimitOrder({
        sender: SENDER,
        order: { ...SPOT_ORDER, expirationBlock: 1n },
      }),
    ],
    [
      'a spot order with every field',
      'a268611acc7e1591766c37ac097425036d8a2a3cd68e8bcd61e01fd338d7e23d',
      encodeCreateSpotLimitOrder({ sender: SENDER, order: FULL_SPOT_ORDER }),
    ],
    [
      'a derivative order',
      '5b720424ceca1acce94c21b20face384d79d337da250d6277178f409883b8717',
      encodeCreateDerivativeLimitOrder({ sender: SENDER, order: STOP_ORDER }),
    ],
    [
      'the cancellation of a derivative order',
      'a02b2112d0bb2bbe19673cb94999f7ad502ea20437099534029f4378e5458c9e',
      encodeCancelDerivativeOrder(cancel),
    ],
    [
      'the cancellation of a derivative order with a cid',
      'aae1ef251a03a61d15581ef3f8beef796d366ae6b8e75fafb11799addfb59402',
      encodeCancelDerivativeOrder({ ...cancel, cid: 'my-order' }),
    ],
  ])('hashes %s like the chain', (_name, expected, msg) => {
    expect(hashV1(msg)).toBe(expected)
  })

  it('hashes several cancellations like the chain', () => {
    expect(
      hashV1(
        encodeCancelDerivativeOrder(cancel),
        encodeCancelDerivativeOrder({ ...cancel, marketId: MARKET_2 }),
      ),
    ).toBe('134d6e727af92c0546b9d4ee5c5e8ea5c0fb76a16cece795a39a97d161545533')
  })

  it.each([undefined, 0n])(
    'refuses limit orders with the expiration block %s',
    (expirationBlock) => {
      for (const msg of [
        encodeCreateSpotLimitOrder({
          sender: SENDER,
          order: { ...SPOT_ORDER, expirationBlock },
        }),
        encodeCreateDerivativeLimitOrder({
          sender: SENDER,
          order: { ...DERIVATIVE_ORDER, expirationBlock },
        }),
      ]) {
        expect(() => toV1TypedData(msg)).toThrow(ValidationError)
        expect(() => toV1TypedData(msg)).toThrow(
          'it has no expiration block. Use V2',
        )
      }
    },
  )

  it('infers string fields on custom messages without exchange or staking hints', () => {
    const customMsg: EncodedMsg = {
      typeUrl: '/custom.v1.MsgExample',
      value: new Uint8Array(),
      toAmino: () => ({
        type: 'custom/MsgExample',
        value: { order_type: 'limit', creation_height: 'v1' },
      }),
    }

    expect(toV1TypedData(customMsg).types.MsgValue).toEqual([
      { name: 'order_type', type: 'string' },
      { name: 'creation_height', type: 'string' },
    ])
  })
})

describe('signed JSON (injective-core v1.21.1)', () => {
  it('writes a spot order', () => {
    const msg = encodeCreateSpotLimitOrder({
      sender: SENDER,
      order: SPOT_ORDER,
    })

    expect(toSignedV2(msg)).toBe(
      `{"@type":"/injective.exchange.v2.MsgCreateSpotLimitOrder","sender":"${SENDER}","order":{"market_id":"${MARKET}","order_info":{"subaccount_id":"${SUBACCOUNT}","fee_recipient":"","price":"25.500000000000000000","quantity":"0.001000000000000000","cid":""},"order_type":"BUY","trigger_price":"0.000000000000000000","expiration_block":"0"}}`,
    )
    expect(toSignedAmino(msg)).toBe(
      `{"type":"exchange/v2/MsgCreateSpotLimitOrder","value":{"order":{"market_id":"${MARKET}","order_info":{"price":"25500000000000000000","quantity":"1000000000000000","subaccount_id":"${SUBACCOUNT}"},"order_type":1,"trigger_price":"0"},"sender":"${SENDER}"}}`,
    )
  })

  it('writes a reduce-only stop order', () => {
    const msg = encodeCreateDerivativeLimitOrder({
      sender: SENDER,
      order: { ...STOP_ORDER, cid: 'a<b>&c', expirationBlock: 123n },
    })

    expect(toSignedV2(msg)).toBe(
      `{"@type":"/injective.exchange.v2.MsgCreateDerivativeLimitOrder","sender":"${SENDER}","order":{"market_id":"${MARKET}","order_info":{"subaccount_id":"${SUBACCOUNT}","fee_recipient":"${OTHER}","price":"25.500000000000000000","quantity":"0.001000000000000000","cid":"a\\u003cb\\u003e\\u0026c"},"order_type":"STOP_SELL","margin":"0.000000000000000000","trigger_price":"24.000000000000000000","expiration_block":"123"}}`,
    )
    expect(msg.toAmino?.().value).toEqual({
      sender: SENDER,
      order: {
        market_id: MARKET,
        order_info: {
          subaccount_id: SUBACCOUNT,
          fee_recipient: OTHER,
          price: PRICE_WIRE,
          quantity: QUANTITY_WIRE,
          cid: 'a<b>&c',
        },
        order_type: 4,
        margin: '0',
        trigger_price: '24000000000000000000',
        expiration_block: '123',
      },
    })
  })

  it('writes cancellations', () => {
    const request = { sender: SENDER, ...CANCEL_BY_HASH }
    const msg = encodeCancelDerivativeOrder(request)

    expect(toSignedV2(msg)).toBe(
      `{"@type":"/injective.exchange.v2.MsgCancelDerivativeOrder","sender":"${SENDER}","market_id":"${MARKET}","subaccount_id":"${SUBACCOUNT}","order_hash":"${ORDER_HASH}","order_mask":1,"cid":""}`,
    )
    expect(toSignedAmino(msg)).toBe(
      `{"type":"exchange/v2/MsgCancelDerivativeOrder","value":{"market_id":"${MARKET}","order_hash":"${ORDER_HASH}","order_mask":1,"sender":"${SENDER}","subaccount_id":"${SUBACCOUNT}"}}`,
    )
    expect(toSignedV2(encodeCancelSpotOrder(request))).toBe(
      `{"@type":"/injective.exchange.v2.MsgCancelSpotOrder","sender":"${SENDER}","market_id":"${MARKET}","subaccount_id":"${SUBACCOUNT}","order_hash":"${ORDER_HASH}","cid":""}`,
    )
  })

  it('writes deposits and margins', () => {
    const deposit = encodeDeposit({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      amount: AMOUNT,
    })
    const margin = encodeIncreasePositionMargin(POSITION_MARGIN)

    expect(toSignedV2(deposit)).toBe(
      `{"@type":"/injective.exchange.v2.MsgDeposit","sender":"${SENDER}","subaccount_id":"${SUBACCOUNT}","amount":{"denom":"${AMOUNT.denom}","amount":"1500000"}}`,
    )
    expect(margin.toProtoJson?.()).toMatchObject({
      amount: '12.345000000000000000',
    })
    expect(margin.toAmino?.().value).toMatchObject({
      amount: '12345000000000000000',
    })
  })

  it('writes every array of a batch in V2 and only the filled in Amino', () => {
    const msg = encodeBatchUpdateOrders({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      spotMarketIdsToCancelAll: [MARKET],
      derivativeOrdersToCancel: [CANCEL_BY_CID],
    })

    expect(toSignedV2(msg)).toBe(
      `{"@type":"/injective.exchange.v2.MsgBatchUpdateOrders","sender":"${SENDER}","subaccount_id":"${SUBACCOUNT}","spot_market_ids_to_cancel_all":["${MARKET}"],"derivative_market_ids_to_cancel_all":[],"spot_orders_to_cancel":[],"derivative_orders_to_cancel":[{"market_id":"${MARKET}","subaccount_id":"${SUBACCOUNT}","order_hash":"","order_mask":1,"cid":"my-order"}],"spot_orders_to_create":[],"derivative_orders_to_create":[],"binary_options_orders_to_cancel":[],"binary_options_market_ids_to_cancel_all":[],"binary_options_orders_to_create":[],"spot_market_orders_to_create":[],"derivative_market_orders_to_create":[],"binary_options_market_orders_to_create":[]}`,
    )
    expect(msg.toAmino?.().value).toEqual({
      sender: SENDER,
      subaccount_id: SUBACCOUNT,
      spot_market_ids_to_cancel_all: [MARKET],
      derivative_orders_to_cancel: [
        {
          market_id: MARKET,
          subaccount_id: SUBACCOUNT,
          order_mask: 1,
          cid: 'my-order',
        },
      ],
    })
  })

  it('leaves out the subaccount of a batch that cancels no market', () => {
    const msg = encodeBatchUpdateOrders({
      sender: SENDER,
      subaccountId: SUBACCOUNT,
      spotOrdersToCreate: [SPOT_ORDER],
    })

    expect(msg.toProtoJson?.()).toMatchObject({ subaccount_id: '' })
    expect(msg.toAmino?.().value).not.toHaveProperty('subaccount_id')
    expect(Generated.MsgBatchUpdateOrders.fromBinary(msg.value)).toMatchObject({
      subaccountId: '',
    })
  })
})
