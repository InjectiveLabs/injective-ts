import { toChainFormat } from '@injectivelabs/utils'
import { EIP712Version } from '@injectivelabs/ts-types'
import { mockFactory, prepareEip712 } from '@injectivelabs/utils/test-utils'
import MsgBatchUpdateOrders from './MsgBatchUpdateOrders.js'
import { getEip712TypedData } from '../../../tx/eip712/eip712.js'
import MsgSubmitGenericProposal from '../../gov/msgs/MsgSubmitGenericProposal.js'
import { IndexerGrpcWeb3GwApi } from './../../../../client/indexer/grpc/IndexerGrpcWeb3GwApi.js'

const marketId = mockFactory.injUsdtSpotMarket.marketId
const derivativeMarketId = mockFactory.derivativeMarketId
const subaccountId = mockFactory.subaccountId

const base = {
  injectiveAddress: mockFactory.injectiveAddress,
  subaccountId,
}

const spotCreate = {
  orderType: 1,
  marketId,
  feeRecipient: mockFactory.injectiveAddress2,
  price: '1.5',
  quantity: '2',
}

const derivativeCreate = {
  orderType: 1,
  marketId: derivativeMarketId,
  feeRecipient: mockFactory.injectiveAddress2,
  price: '1.5',
  quantity: '2',
  margin: '3',
}

type Field = { name: string; type: string }

const typedV1 = (message: MsgBatchUpdateOrders) => {
  const { eip712Args } = prepareEip712({ messages: message })
  const typedData = getEip712TypedData(eip712Args)
  const types = typedData.types as Record<string, Field[]>

  return {
    value: message.toEip712().value as Record<string, any>,
    msgValue: types.MsgValue,
    types,
  }
}

const orderInfo = (price: string, quantity: string, cid?: string) => ({
  subaccount_id: subaccountId,
  fee_recipient: mockFactory.injectiveAddress2,
  price: toChainFormat(price).toFixed(),
  quantity: toChainFormat(quantity).toFixed(),
  ...(cid ? { cid } : {}),
})

describe('MsgBatchUpdateOrders', () => {
  it('scales a spot create without a cid and drops unused lists', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      spotOrdersToCreate: [spotCreate],
    })
    const { value, msgValue, types } = typedV1(message)
    const order = value.spot_orders_to_create[0]

    expect(Object.keys(value)).toEqual(['sender', 'spot_orders_to_create'])
    expect(Object.keys(order)).toEqual([
      'market_id',
      'order_info',
      'order_type',
      'trigger_price',
    ])
    expect(order.order_info).toEqual(orderInfo('1.5', '2'))
    expect(order.order_type).toBe(1)
    expect(order.trigger_price).toBe(toChainFormat(0).toFixed())
    expect(msgValue.map((field) => field.name)).toEqual([
      'sender',
      'spot_orders_to_create',
    ])
    expect(types.TypeSpotOrdersToCreate.map((field) => field.name)).toEqual([
      'market_id',
      'order_info',
      'order_type',
      'trigger_price',
    ])
    expect(
      types.TypeSpotOrdersToCreateOrderInfo.map((field) => field.name),
    ).toEqual(['subaccount_id', 'fee_recipient', 'price', 'quantity'])
  })

  it('scales a derivative create without a cid', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      derivativeOrdersToCreate: [derivativeCreate],
    })
    const { value, types } = typedV1(message)
    const order = value.derivative_orders_to_create[0]

    expect(Object.keys(order)).toEqual([
      'market_id',
      'order_info',
      'order_type',
      'margin',
      'trigger_price',
    ])
    expect(order.order_info).toEqual(orderInfo('1.5', '2'))
    expect(order.margin).toBe(toChainFormat('3').toFixed())
    expect(order.trigger_price).toBe(toChainFormat(0).toFixed())
    expect(
      types.TypeDerivativeOrdersToCreate.map((field) => field.name),
    ).toEqual([
      'market_id',
      'order_info',
      'order_type',
      'margin',
      'trigger_price',
    ])
  })

  it('keeps a cid on a created order when one is set', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      spotOrdersToCreate: [{ ...spotCreate, cid: 'cid-1' }],
    })
    const order = message.toEip712().value.spot_orders_to_create[0]

    expect(order.order_info.cid).toBe('cid-1')
    expect(Object.keys(order.order_info)).toEqual([
      'subaccount_id',
      'fee_recipient',
      'price',
      'quantity',
      'cid',
    ])
  })

  it('keeps subaccount_id for a spot cancel-all and drops unused lists', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      spotMarketIdsToCancelAll: [marketId],
    })
    const { value, msgValue } = typedV1(message)

    expect(value).toEqual({
      sender: base.injectiveAddress,
      subaccount_id: subaccountId,
      spot_market_ids_to_cancel_all: [marketId],
    })
    expect(msgValue.map((field) => field.name)).toEqual([
      'sender',
      'subaccount_id',
      'spot_market_ids_to_cancel_all',
    ])
  })

  it('keeps subaccount_id for a derivative cancel-all', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      derivativeMarketIdsToCancelAll: [derivativeMarketId],
    })
    const { value, msgValue } = typedV1(message)

    expect(value).toEqual({
      sender: base.injectiveAddress,
      subaccount_id: subaccountId,
      derivative_market_ids_to_cancel_all: [derivativeMarketId],
    })
    expect(msgValue.map((field) => field.name)).toEqual([
      'sender',
      'subaccount_id',
      'derivative_market_ids_to_cancel_all',
    ])
  })

  it('leaves amino and web3gw on the full field list', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      spotOrdersToCreate: [spotCreate],
    })
    const amino = message.toAmino()
    const web3 = message.toWeb3Gw()
    // toAmino() is declared as the camelCase proto type. The chain value is snake_case.
    const aminoValue = amino.value as Record<string, any>

    expect(aminoValue.spot_orders_to_create[0].order_info.price).toBe('1.5')
    expect(aminoValue.binary_options_orders_to_cancel).toEqual([])
    expect(aminoValue.binary_options_market_ids_to_cancel_all).toEqual([])
    expect(aminoValue.binary_options_orders_to_create).toEqual([])
    expect(web3).toMatchObject({
      '@type': '/injective.exchange.v1beta1.MsgBatchUpdateOrders',
      binary_options_orders_to_cancel: [],
      binary_options_market_ids_to_cancel_all: [],
      binary_options_orders_to_create: [],
    })
    expect(message.toEip712V2()).toEqual(web3)
    expect(message.toEip712().value).not.toHaveProperty(
      'binary_options_orders_to_cancel',
    )
  })

  describe('individual cancels', () => {
    const omitted = (path: string) =>
      `EIP712_v1 cannot sign an omitted field (${path}). Please use EIP712_v2`

    it('rejects a cancel-by-hash instead of signing a zero order_mask', () => {
      const message = MsgBatchUpdateOrders.fromJSON({
        ...base,
        spotOrdersToCancel: [
          {
            marketId,
            subaccountId,
            orderHash: mockFactory.orderHash,
          },
        ],
      })
      const { eip712Args } = prepareEip712({ messages: message })

      expect(message.toEip712().value.spot_orders_to_cancel).toEqual([
        {
          market_id: marketId,
          subaccount_id: subaccountId,
          order_hash: mockFactory.orderHash,
        },
      ])
      expect(message.toEip712Types().get('TypeSpotOrdersToCancel')).toEqual([
        { name: 'market_id', type: 'string' },
        { name: 'subaccount_id', type: 'string' },
        { name: 'order_hash', type: 'string' },
        { name: 'order_mask', type: 'int32' },
      ])
      expect(() => getEip712TypedData(eip712Args)).toThrow(
        omitted('msgs[0].value.spot_orders_to_cancel[0].order_mask'),
      )
    })

    it('rejects a cancel-by-cid', () => {
      const message = MsgBatchUpdateOrders.fromJSON({
        ...base,
        spotOrdersToCancel: [
          {
            marketId,
            subaccountId,
            cid: 'order-1',
          },
        ],
      })
      const { eip712Args } = prepareEip712({ messages: message })

      expect(message.toEip712().value.spot_orders_to_cancel).toEqual([
        {
          market_id: marketId,
          subaccount_id: subaccountId,
          cid: 'order-1',
        },
      ])
      expect(
        message
          .toEip712Types()
          .get('TypeSpotOrdersToCancel')
          ?.map((field) => field.name),
      ).toEqual(['market_id', 'subaccount_id', 'order_mask', 'cid'])
      expect(() => getEip712TypedData(eip712Args)).toThrow(
        omitted('msgs[0].value.spot_orders_to_cancel[0].order_mask'),
      )
    })

    it('rejects a derivative cancel-by-hash', () => {
      const message = MsgBatchUpdateOrders.fromJSON({
        ...base,
        derivativeOrdersToCancel: [
          {
            marketId: derivativeMarketId,
            subaccountId,
            orderHash: mockFactory.orderHash,
          },
        ],
      })
      const { eip712Args } = prepareEip712({ messages: message })

      expect(() => getEip712TypedData(eip712Args)).toThrow(
        omitted('msgs[0].value.derivative_orders_to_cancel[0].order_mask'),
      )
    })
  })

  it('still rejects a nested proposal on the empty-list check', () => {
    const proposal = MsgSubmitGenericProposal.fromJSON({
      title: 'Test Proposal',
      summary: 'Test Summary',
      expedited: true,
      proposer: base.injectiveAddress,
      metadata: 'Test Metadata',
      messages: [
        MsgBatchUpdateOrders.fromJSON({
          ...base,
          spotOrdersToCreate: [spotCreate],
        }),
      ],
      deposit: { amount: '1', denom: 'inj' },
    })
    const { eip712Args } = prepareEip712({ messages: proposal })

    expect(() => getEip712TypedData(eip712Args)).toThrow(
      'Array with length 0 found',
    )
  })

  describe('EIP712 v1 matches Web3Gw', () => {
    const cases: Array<[string, MsgBatchUpdateOrders]> = [
      [
        'spot create without a cid',
        MsgBatchUpdateOrders.fromJSON({
          ...base,
          spotOrdersToCreate: [spotCreate],
        }),
      ],
      [
        'derivative create without a cid',
        MsgBatchUpdateOrders.fromJSON({
          ...base,
          derivativeOrdersToCreate: [derivativeCreate],
        }),
      ],
      [
        'spot cancel-all',
        MsgBatchUpdateOrders.fromJSON({
          ...base,
          spotMarketIdsToCancelAll: [marketId],
        }),
      ],
      [
        'derivative cancel-all',
        MsgBatchUpdateOrders.fromJSON({
          ...base,
          derivativeMarketIdsToCancelAll: [derivativeMarketId],
        }),
      ],
    ]

    it.each(cases)('%s', async (_name, message) => {
      const { endpoints, eip712Args, prepareEip712Request } = prepareEip712({
        messages: message,
      })
      const txResponse = await new IndexerGrpcWeb3GwApi(
        endpoints.indexer,
      ).prepareEip712Request({
        ...prepareEip712Request,
        eip712Version: EIP712Version.V1,
      })

      expect(getEip712TypedData(eip712Args)).toStrictEqual(
        JSON.parse(txResponse.data),
      )
    })
  })
})
