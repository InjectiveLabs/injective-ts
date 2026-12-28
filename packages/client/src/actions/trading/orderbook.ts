import { normalizeDecimalString } from '../../encoding/decimal.js'

export type PriceLevel = {
  readonly price: string
  readonly quantity: string
  readonly timestamp: number
}

export type PriceLevelUpdate = PriceLevel & {
  readonly isActive: boolean
}

export type Orderbook = {
  readonly sequence: bigint
  readonly buys: readonly PriceLevel[]
  readonly sells: readonly PriceLevel[]
}

export type OrderbookUpdate = {
  readonly sequence: bigint
  readonly buys: readonly PriceLevelUpdate[]
  readonly sells: readonly PriceLevelUpdate[]
}

type ComparePrices = (a: string, b: string) => number

const compareText = (a: string, b: string): number =>
  a === b ? 0 : a < b ? -1 : 1

const comparePositiveDecimals: ComparePrices = (a, b) => {
  const [wholeA = '', fractionA = ''] = a.split('.')
  const [wholeB = '', fractionB = ''] = b.split('.')

  return (
    wholeA.length - wholeB.length ||
    compareText(wholeA, wholeB) ||
    compareText(fractionA, fractionB)
  )
}

const ascending: ComparePrices = comparePositiveDecimals
const descending: ComparePrices = (a, b) => comparePositiveDecimals(b, a)

const normalizeLevel = (level: PriceLevel): PriceLevel => {
  const price = normalizeDecimalString(level.price)

  return price === level.price ? level : { ...level, price }
}

const findPosition = (
  levels: readonly PriceLevel[],
  price: string,
  compare: ComparePrices,
): number => {
  let start = 0
  let end = levels.length

  while (start < end) {
    const middle = (start + end) >>> 1

    if (compare(levels[middle]!.price, price) < 0) {
      start = middle + 1
    } else {
      end = middle
    }
  }

  return start
}

const updateLevels = (
  levels: readonly PriceLevel[],
  updates: readonly PriceLevelUpdate[],
  compare: ComparePrices,
): readonly PriceLevel[] => {
  if (updates.length === 0) {
    return levels
  }

  const updated = levels.map(normalizeLevel)

  for (const { isActive, ...rawLevel } of updates) {
    const level = normalizeLevel(rawLevel)
    const position = findPosition(updated, level.price, compare)
    const known = updated[position]
    const isKnown = known !== undefined && known.price === level.price

    updated.splice(position, isKnown ? 1 : 0, ...(isActive ? [level] : []))
  }

  return updated
}

export const toPriceLevelUpdate = (
  level: PriceLevel,
  isActive: boolean,
): PriceLevelUpdate => ({
  ...normalizeLevel(level),
  isActive: isActive && normalizeDecimalString(level.quantity) !== '0',
})

export const sortOrderbook = <Book extends Orderbook>(
  orderbook: Book,
): Book => ({
  ...orderbook,
  buys: orderbook.buys
    .map(normalizeLevel)
    .sort((a, b) => descending(a.price, b.price)),
  sells: orderbook.sells
    .map(normalizeLevel)
    .sort((a, b) => ascending(a.price, b.price)),
})

export const applyOrderbookUpdate = <Book extends Orderbook>(
  orderbook: Book,
  { buys, sells, sequence }: OrderbookUpdate,
): Book => ({
  ...orderbook,
  sequence,
  buys: updateLevels(orderbook.buys, buys, descending),
  sells: updateLevels(orderbook.sells, sells, ascending),
})

export const limitDepth = <Book extends Orderbook>(
  orderbook: Book,
  depth?: number,
): Book => ({
  ...orderbook,
  buys: orderbook.buys.slice(0, depth),
  sells: orderbook.sells.slice(0, depth),
})
