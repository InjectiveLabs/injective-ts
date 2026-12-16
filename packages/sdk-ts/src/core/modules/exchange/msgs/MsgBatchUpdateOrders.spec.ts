import { toChainFormat } from '@injectivelabs/utils'
import { mockFactory, prepareEip712 } from '@injectivelabs/utils/test-utils'
import MsgBatchUpdateOrders from './MsgBatchUpdateOrders.js'
import { getEip712TypedData } from '../../../tx/eip712/eip712.js'

const marketId = mockFactory.injUsdtSpotMarket.marketId
const derivativeMarketId = mockFactory.derivativeMarketId
const subaccountId = mockFactory.subaccountId

const base = {
  injectiveAddress: mockFactory.injectiveAddress,
  subaccountId,
}

const sign = (message: MsgBatchUpdateOrders) => {
  const { eip712Args } = prepareEip712({ messages: message })

  return getEip712TypedData(eip712Args)
}

describe('MsgBatchUpdateOrders', () => {
  it('signs a spot create without empty lists', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      spotOrdersToCreate: [
        {
          orderType: 1,
          marketId,
          feeRecipient: mockFactory.injectiveAddress2,
          price: '1.5',
          quantity: '2',
        },
      ],
    })
    const value = message.toEip712().value as Record<string, any>
    const order = value.spot_orders_to_create[0]

    expect(value.spot_orders_to_create).toHaveLength(1)
    expect(value).not.toHaveProperty('spot_orders_to_cancel')
    expect(value).not.toHaveProperty('derivative_orders_to_create')
    expect(value).not.toHaveProperty('binary_options_orders_to_create')
    expect(value).not.toHaveProperty('binary_options_market_ids_to_cancel_all')
    expect(order.order_info.price).toBe(toChainFormat('1.5').toFixed())
    expect(order.order_info.quantity).toBe(toChainFormat('2').toFixed())
    expect(order).not.toHaveProperty('cid')
    expect(() => sign(message)).not.toThrow()
  })

  it('signs a derivative create and a cancel-all', () => {
    const message = MsgBatchUpdateOrders.fromJSON({
      ...base,
      derivativeMarketIdsToCancelAll: [derivativeMarketId],
      derivativeOrdersToCreate: [
        {
          orderType: 1,
          marketId: derivativeMarketId,
          feeRecipient: mockFactory.injectiveAddress2,
          price: '10',
          margin: '1',
          quantity: '0.1',
        },
      ],
    })
    const value = message.toEip712().value as Record<string, any>

    expect(value.subaccount_id).toBe(subaccountId)
    expect(value.derivative_market_ids_to_cancel_all).toEqual([
      derivativeMarketId,
    ])
    expect(value.derivative_orders_to_create[0].margin).toBe(
      toChainFormat('1').toFixed(),
    )
    expect(value).not.toHaveProperty('derivative_orders_to_cancel')
    expect(() => sign(message)).not.toThrow()
  })

  it('refuses an individual cancel because order_mask is omitted', () => {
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
    const value = message.toEip712().value as Record<string, any>

    expect(value.spot_orders_to_cancel[0]).not.toHaveProperty('order_mask')
    expect(() => sign(message)).toThrow(/order_mask/)
  })
})
