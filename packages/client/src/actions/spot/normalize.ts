import { WIRE_ORDER_SIDES } from '../trading/orderTypes.js'
import { toPriceLevelUpdate } from '../trading/orderbook.js'
import { decodeIndexerResponse } from '../trading/callIndexer.js'
import {
  SpotOrderState,
  SpotExecutionSide,
  SpotMarketStatusFilter,
} from './types.js'
import {
  chainQuoteToHuman,
  spotChainPriceToHuman,
  spotChainQuantityToHuman,
} from '../../encoding/trading.js'
import type { Hex } from '../../types/index.js'
import type { OrderbookUpdate } from '../trading/orderbook.js'
import type {
  SpotSide,
  SpotOrder,
  SpotTrade,
  SpotMarket,
  SpotOrderbook,
  SpotPriceLevel,
} from './types.js'
import type {
  OrderbookMessage,
  SpotOrderMessage,
  SpotTradeMessage,
  PriceLevelMessage,
  SpotMarketMessage,
  OrderbookUpdatesMessage,
} from './spot-service.js'

const ORDER_STATES: Partial<Record<string, SpotOrderState>> = {
  booked: SpotOrderState.booked,
  filled: SpotOrderState.filled,
  canceled: SpotOrderState.canceled,
  partial_filled: SpotOrderState.partialFilled,
}

const findValue = <T extends string>(
  values: Record<T, T>,
  value: string,
): T | undefined => Object.values<T>(values).find((known) => known === value)

const toSide = (value: string): SpotSide => {
  const side = WIRE_ORDER_SIDES.get(value)

  if (!side) {
    throw new Error(`Unknown side: ${value}`)
  }

  return side
}

const isKnownHash = (hash: string): boolean => /[1-9a-f]/i.test(hash.slice(2))

const toPriceLevel = (
  { price, quantity, timestamp }: PriceLevelMessage,
  { baseDecimals, quoteDecimals }: SpotMarket,
): SpotPriceLevel => ({
  price: spotChainPriceToHuman(price, baseDecimals, quoteDecimals),
  quantity: spotChainQuantityToHuman(quantity, baseDecimals),
  timestamp: Number(timestamp),
})

export const toSpotMarket = (
  message: SpotMarketMessage,
): SpotMarket | undefined =>
  decodeIndexerResponse(() => {
    const { baseDenom, quoteDenom, baseTokenMeta, quoteTokenMeta } = message

    if (!baseTokenMeta || !quoteTokenMeta) {
      return undefined
    }

    const { decimals: baseDecimals } = baseTokenMeta
    const { decimals: quoteDecimals } = quoteTokenMeta

    return {
      marketId: message.marketId as Hex,
      ticker: message.ticker,
      marketStatus:
        findValue(SpotMarketStatusFilter, message.marketStatus) ??
        'unspecified',
      baseDenom,
      quoteDenom,
      baseDecimals,
      quoteDecimals,
      makerFeeRate: message.makerFeeRate,
      takerFeeRate: message.takerFeeRate,
      minPriceTickSize: spotChainPriceToHuman(
        message.minPriceTickSize,
        baseDecimals,
        quoteDecimals,
      ),
      minQuantityTickSize: spotChainQuantityToHuman(
        message.minQuantityTickSize,
        baseDecimals,
      ),
      minNotional: chainQuoteToHuman(message.minNotional || '0', quoteDecimals),
    }
  })

export const toSpotOrderbook = (
  { buys, sells, sequence }: OrderbookMessage,
  market: SpotMarket,
): SpotOrderbook =>
  decodeIndexerResponse(() => ({
    marketId: market.marketId,
    sequence,
    buys: buys.map((level) => toPriceLevel(level, market)),
    sells: sells.map((level) => toPriceLevel(level, market)),
  }))

export const toSpotOrderbookUpdate = (
  { buys, sells, sequence }: OrderbookUpdatesMessage,
  market: SpotMarket,
): OrderbookUpdate =>
  decodeIndexerResponse(() => ({
    sequence,
    buys: buys.map((level) =>
      toPriceLevelUpdate(toPriceLevel(level, market), level.isActive),
    ),
    sells: sells.map((level) =>
      toPriceLevelUpdate(toPriceLevel(level, market), level.isActive),
    ),
  }))

export const toSpotOrder = (
  message: SpotOrderMessage,
  { baseDecimals, quoteDecimals }: SpotMarket,
): SpotOrder =>
  decodeIndexerResponse(() => ({
    orderHash: message.orderHash,
    marketId: message.marketId as Hex,
    subaccountId: message.subaccountId as Hex,
    orderSide: toSide(message.orderSide),
    price: spotChainPriceToHuman(message.price, baseDecimals, quoteDecimals),
    quantity: spotChainQuantityToHuman(message.quantity, baseDecimals),
    unfilledQuantity: spotChainQuantityToHuman(
      message.unfilledQuantity,
      baseDecimals,
    ),
    state: ORDER_STATES[message.state] ?? SpotOrderState.unspecified,
    feeRecipient: message.feeRecipient,
    createdAt: Number(message.createdAt),
    updatedAt: Number(message.updatedAt),
    ...(isKnownHash(message.txHash) && { txHash: message.txHash }),
    ...(message.cid && { cid: message.cid }),
  }))

export const toSpotTrade = (
  message: SpotTradeMessage,
  market: SpotMarket,
): SpotTrade =>
  decodeIndexerResponse(() => {
    if (!message.price) {
      throw new Error(`The trade ${message.tradeId} has no price`)
    }

    const { price, quantity } = toPriceLevel(message.price, market)
    const executionSide = findValue(SpotExecutionSide, message.executionSide)

    return {
      tradeId: message.tradeId,
      orderHash: message.orderHash,
      marketId: message.marketId as Hex,
      subaccountId: message.subaccountId as Hex,
      direction: toSide(message.tradeDirection),
      ...(executionSide && { executionSide }),
      executionType: message.tradeExecutionType,
      price,
      quantity,
      fee: chainQuoteToHuman(message.fee || '0', market.quoteDecimals),
      feeRecipient: message.feeRecipient,
      executedAt: Number(message.executedAt),
      ...(message.cid && { cid: message.cid }),
    }
  })
