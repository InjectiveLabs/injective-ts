import { joinPath } from './withPath.js'
import { isExactDecimal } from './schemas.js'
import { ValidationError } from '../../errors/index.js'
import {
  OrderType,
  roundUpToTick,
  roundDownToTick,
  assertTickMultiple,
} from '../../encoding/trading.js'

export type MarketTicks = {
  readonly minPriceTickSize: string
  readonly minQuantityTickSize: string
}

type OrderAmounts = {
  readonly price: string
  readonly quantity: string
}

type TickPolicy = {
  readonly strictTick: boolean
  readonly skipRounding: boolean
}

type TickOrder = OrderAmounts &
  TickPolicy & {
    readonly marketId: string
    readonly market?: MarketTicks
  }

export type RoundOrderParams = {
  readonly order: TickOrder
  readonly orderType: OrderType
  readonly ticks: ReadonlyMap<string, MarketTicks>
  readonly path?: string
}

type RoundToTickParams = {
  readonly value: string
  readonly tickSize: string
  readonly path: string
  readonly isStrict: boolean
  readonly direction: 'up' | 'down'
}

const SELL_ORDER_TYPES: readonly OrderType[] = [
  OrderType.sell,
  OrderType.stopSell,
  OrderType.takeSell,
  OrderType.sellAtomic,
  OrderType.sellPostOnly,
]

export class TickMismatchError extends ValidationError {}

const roundToTick = ({
  path,
  value,
  tickSize,
  isStrict,
  direction,
}: RoundToTickParams): string => {
  try {
    if (isStrict) {
      assertTickMultiple(value, tickSize, path)

      return value
    }

    return direction === 'up'
      ? roundUpToTick(value, tickSize)
      : roundDownToTick(value, tickSize)
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error
    }

    const { message } = error

    throw new TickMismatchError(message, {
      cause: error,
      issues: [{ path, message }],
    })
  }
}

export const isPreciseEnough = (
  value: string,
  { strictTick, skipRounding }: TickPolicy,
): boolean => !(strictTick || skipRounding) || isExactDecimal(value)

export const needsLookup = ({ market, skipRounding }: TickOrder): boolean =>
  !market && !skipRounding

export const roundOrder = ({
  path,
  order,
  ticks,
  orderType,
}: RoundOrderParams): OrderAmounts => {
  const { price, market, quantity, marketId, skipRounding } = order
  const marketTicks = skipRounding ? undefined : (market ?? ticks.get(marketId))

  if (!marketTicks) {
    return { price, quantity }
  }

  const { strictTick: isStrict } = order

  return {
    price: roundToTick({
      isStrict,
      value: price,
      path: joinPath(path, 'price'),
      tickSize: marketTicks.minPriceTickSize,
      direction: SELL_ORDER_TYPES.includes(orderType) ? 'up' : 'down',
    }),
    quantity: roundToTick({
      isStrict,
      value: quantity,
      direction: 'down',
      path: joinPath(path, 'quantity'),
      tickSize: marketTicks.minQuantityTickSize,
    }),
  }
}
