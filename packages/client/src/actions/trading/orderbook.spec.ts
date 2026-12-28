import { it, expect, describe } from 'vitest'
import {
  limitDepth,
  sortOrderbook,
  toPriceLevelUpdate,
  applyOrderbookUpdate,
} from './orderbook.js'
import type { Orderbook, PriceLevel } from './orderbook.js'

const level = (price: string, quantity: string, timestamp = 1): PriceLevel => ({
  price,
  quantity,
  timestamp,
})

describe('orderbook', () => {
  it('sorts buys descending and sells ascending across mixed decimal formats', () => {
    const book: Orderbook = {
      sequence: 1n,
      buys: [
        level('01.50', '2'),
        level('10.00', '1'),
        level('0.050', '4'),
        level('2', '3'),
        level('1.05', '5'),
      ],
      sells: [
        level('100.0', '1'),
        level('2.00', '3'),
        level('01.50', '2'),
        level('10', '4'),
        level('1.050', '5'),
      ],
    }

    const sorted = sortOrderbook(book)

    expect(sorted.buys.map(({ price }) => price)).toEqual([
      '10',
      '2',
      '1.5',
      '1.05',
      '0.05',
    ])
    expect(sorted.sells.map(({ price }) => price)).toEqual([
      '1.05',
      '1.5',
      '2',
      '10',
      '100',
    ])
  })

  it('matches, updates, inserts, and removes unnormalized equivalent prices', () => {
    const initial = sortOrderbook({
      sequence: 10n,
      buys: [level('1.0', '5'), level('1.50', '3')],
      sells: [level('2.00', '4'), level('10.500', '2')],
    })

    const next = applyOrderbookUpdate(initial, {
      sequence: 11n,
      buys: [
        toPriceLevelUpdate(level('01.500', '9', 2), true),
        toPriceLevelUpdate(level('001', '0.00', 2), true),
        toPriceLevelUpdate(level('01.250', '7', 2), true),
      ],
      sells: [
        toPriceLevelUpdate(level('2', '8', 2), true),
        toPriceLevelUpdate(level('010.5', '2', 2), false),
        toPriceLevelUpdate(level('1.750', '6', 2), true),
      ],
    })

    expect(next).toEqual({
      sequence: 11n,
      buys: [level('1.5', '9', 2), level('1.25', '7', 2)],
      sells: [level('1.75', '6', 2), level('2', '8', 2)],
    })
  })

  it('treats zero quantities in any decimal representation as inactive', () => {
    expect(toPriceLevelUpdate(level('01.50', '0.000'), true)).toEqual({
      price: '1.5',
      quantity: '0.000',
      timestamp: 1,
      isActive: false,
    })
  })

  it('limits depth on both sides without mutating the book', () => {
    const book = sortOrderbook({
      sequence: 1n,
      buys: [level('3', '1'), level('2', '1'), level('1', '1')],
      sells: [level('4', '1'), level('5', '1'), level('6', '1')],
    })

    expect(limitDepth(book, 2)).toEqual({
      sequence: 1n,
      buys: [level('3', '1'), level('2', '1')],
      sells: [level('4', '1'), level('5', '1')],
    })
    expect(book.buys).toHaveLength(3)
  })
})
