import type { OrderType } from '../../encoding/trading.js'

type OrderTypeKey = keyof typeof OrderType

export const WIRE_ORDER_TYPES = {
  buy: 'buy',
  sell: 'sell',
  stopBuy: 'stop_buy',
  stopSell: 'stop_sell',
  takeBuy: 'take_buy',
  takeSell: 'take_sell',
  buyPostOnly: 'buy_po',
  sellPostOnly: 'sell_po',
  buyAtomic: 'buy_atomic',
  sellAtomic: 'sell_atomic',
} as const satisfies Record<OrderTypeKey, string>

export type OrderSide = 'buy' | 'sell'

export const WIRE_ORDER_SIDES: ReadonlyMap<string, OrderSide> =
  /* @__PURE__ */ new Map<string, OrderSide>([
    [WIRE_ORDER_TYPES.buy, 'buy'],
    [WIRE_ORDER_TYPES.sell, 'sell'],
    [WIRE_ORDER_TYPES.stopBuy, 'buy'],
    [WIRE_ORDER_TYPES.stopSell, 'sell'],
    [WIRE_ORDER_TYPES.takeBuy, 'buy'],
    [WIRE_ORDER_TYPES.takeSell, 'sell'],
    [WIRE_ORDER_TYPES.buyPostOnly, 'buy'],
    [WIRE_ORDER_TYPES.sellPostOnly, 'sell'],
    [WIRE_ORDER_TYPES.buyAtomic, 'buy'],
    [WIRE_ORDER_TYPES.sellAtomic, 'sell'],
  ])
