import { WIRE_ORDER_TYPES } from '../trading/orderTypes.js'
import { toPriceLevelUpdate } from '../trading/orderbook.js'
import { UnexpectedResponseError } from '../../errors/index.js'
import { decodeIndexerResponse } from '../trading/decodeIndexerResponse.js'
import {
  shiftDecimalString,
  derivativeChainPriceToHuman,
} from '../../encoding/trading.js'
import {
  DerivativeOrderSide,
  DerivativeOrderType,
  DerivativeOrderState,
  DerivativeMarketType,
  DerivativeExecutionSide,
  DerivativePositionDirection,
  DerivativeMarketStatusFilter,
} from './types.js'
import type {
  PriceLevel,
  DerivativeLimitOrder,
  DerivativeMarketInfo,
  DerivativePositionV2,
  OrderbookLevelUpdates,
  DerivativeLimitOrderbookV2,
  FundingRate as FundingRateMessage,
  DerivativeTrade as DerivativeTradeMessage,
  PriceLevelUpdate as PriceLevelUpdateMessage,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import type { Hex } from '../../types/index.js'
import type { OrderbookUpdate, PriceLevelUpdate } from '../trading/orderbook.js'
import type {
  FundingRate,
  DerivativeOrder,
  DerivativeTrade,
  DerivativeMarket,
  DerivativePosition,
  DerivativeOrderbook,
  DerivativePriceLevel,
  DerivativeListedOrderType,
} from './types.js'

type QuoteScaling = { readonly quoteDecimals: number }

const MS_PER_SECOND = 1_000

const EMPTY_HASH = /^(?:0x)?0*$/

const ORDER_STATES: Partial<Record<string, DerivativeOrderState>> = {
  booked: DerivativeOrderState.booked,
  filled: DerivativeOrderState.filled,
  canceled: DerivativeOrderState.canceled,
  triggered: DerivativeOrderState.triggered,
  partial_filled: DerivativeOrderState.partialFilled,
}

const requireValue = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) {
    throw new UnexpectedResponseError(`The server returned no valid ${name}`)
  }

  return value
}

const findName = <Name extends string>(
  names: Record<Name, Name>,
  value: string,
): Name | undefined => Object.values<Name>(names).find((name) => name === value)

const pick = <Name extends string>(
  names: Record<Name, Name>,
  value: string,
  field: string,
): Name => requireValue(findName(names, value), field)

const toMilliseconds = (seconds: bigint): number =>
  Number(seconds) * MS_PER_SECOND

const normalizeDecimal = (value: string): string => shiftDecimalString(value, 0)

const isPresent = (value: string): boolean => value !== '' && value !== '0'

const toMarketType = ({
  isPerpetual,
  expiryFuturesMarketInfo,
}: DerivativeMarketInfo): DerivativeMarketType => {
  if (isPerpetual) {
    return DerivativeMarketType.perpetual
  }

  return expiryFuturesMarketInfo
    ? DerivativeMarketType.expiry
    : DerivativeMarketType.unknown
}

export const toWireOrderType = (orderType: DerivativeOrderType): string =>
  WIRE_ORDER_TYPES[orderType]

const toOrderType = (wireName: string): DerivativeListedOrderType =>
  Object.values(DerivativeOrderType).find(
    (orderType) => WIRE_ORDER_TYPES[orderType] === wireName,
  ) ?? 'unspecified'

export const toDerivativeMarket = (
  market: DerivativeMarketInfo,
): DerivativeMarket | undefined =>
  decodeIndexerResponse(() => {
    if (!market.quoteTokenMeta) {
      return undefined
    }

    const { decimals: quoteDecimals } = market.quoteTokenMeta
    const toHuman = (value: string) =>
      derivativeChainPriceToHuman(value, quoteDecimals)
    const { perpetualMarketInfo, perpetualMarketFunding } = market
    const { expiryFuturesMarketInfo: expiry } = market

    return {
      marketId: market.marketId as Hex,
      ticker: market.ticker,
      marketStatus:
        findName(DerivativeMarketStatusFilter, market.marketStatus) ??
        'unspecified',
      marketType: toMarketType(market),
      quoteDenom: market.quoteDenom,
      quoteDecimals,
      oracleBase: market.oracleBase,
      oracleQuote: market.oracleQuote,
      oracleType: market.oracleType,
      initialMarginRatio: normalizeDecimal(market.initialMarginRatio),
      maintenanceMarginRatio: normalizeDecimal(market.maintenanceMarginRatio),
      makerFeeRate: normalizeDecimal(market.makerFeeRate),
      takerFeeRate: normalizeDecimal(market.takerFeeRate),
      minPriceTickSize: toHuman(market.minPriceTickSize),
      minQuantityTickSize: normalizeDecimal(market.minQuantityTickSize),
      minNotional: toHuman(market.minNotional || '0'),
      ...(market.isPerpetual &&
        perpetualMarketInfo && {
          perpetualInfo: {
            hourlyFundingRateCap: normalizeDecimal(
              perpetualMarketInfo.hourlyFundingRateCap,
            ),
            hourlyInterestRate: normalizeDecimal(
              perpetualMarketInfo.hourlyInterestRate,
            ),
            nextFundingAt: toMilliseconds(
              perpetualMarketInfo.nextFundingTimestamp,
            ),
            fundingIntervalSeconds: Number(perpetualMarketInfo.fundingInterval),
            ...(perpetualMarketFunding?.lastFundingRate && {
              lastFundingRate: normalizeDecimal(
                perpetualMarketFunding.lastFundingRate,
              ),
            }),
            ...(perpetualMarketFunding?.cumulativeFunding && {
              cumulativeFunding: toHuman(
                perpetualMarketFunding.cumulativeFunding,
              ),
            }),
          },
        }),
      ...(!market.isPerpetual &&
        expiry && {
          expiryInfo: {
            expiresAt: toMilliseconds(expiry.expirationTimestamp),
            ...(isPresent(expiry.settlementPrice) && {
              settlementPrice: toHuman(expiry.settlementPrice),
            }),
          },
        }),
    }
  })

const toPriceLevel = (
  { price, quantity, timestamp }: PriceLevel,
  quoteDecimals: number,
): DerivativePriceLevel => ({
  price: derivativeChainPriceToHuman(price, quoteDecimals),
  quantity: normalizeDecimal(quantity),
  timestamp: Number(timestamp),
})

export const toDerivativeOrderbook = (
  orderbook: DerivativeLimitOrderbookV2 | undefined,
  { marketId, quoteDecimals }: DerivativeMarket,
): DerivativeOrderbook =>
  decodeIndexerResponse(() => {
    const { buys, sells, sequence } = requireValue(orderbook, 'orderbook')

    return {
      marketId,
      sequence,
      buys: buys.map((level) => toPriceLevel(level, quoteDecimals)),
      sells: sells.map((level) => toPriceLevel(level, quoteDecimals)),
    }
  })

export const toOrderbookUpdate = (
  { buys, sells, sequence }: OrderbookLevelUpdates,
  { quoteDecimals }: QuoteScaling,
): OrderbookUpdate =>
  decodeIndexerResponse(() => {
    const toLevelUpdate = (update: PriceLevelUpdateMessage): PriceLevelUpdate =>
      toPriceLevelUpdate(toPriceLevel(update, quoteDecimals), update.isActive)

    return {
      sequence,
      buys: buys.map(toLevelUpdate),
      sells: sells.map(toLevelUpdate),
    }
  })

export const toDerivativeOrder = (
  order: DerivativeLimitOrder,
  { quoteDecimals }: QuoteScaling,
): DerivativeOrder =>
  decodeIndexerResponse(() => {
    const { cid, txHash, triggerPrice, placedOrderHash } = order
    const toHuman = (value: string) =>
      derivativeChainPriceToHuman(value, quoteDecimals)

    return {
      orderHash: order.orderHash,
      marketId: order.marketId as Hex,
      subaccountId: order.subaccountId as Hex,
      orderSide: pick(DerivativeOrderSide, order.orderSide, 'order side'),
      orderType: toOrderType(order.orderType),
      price: toHuman(order.price),
      quantity: normalizeDecimal(order.quantity),
      unfilledQuantity: normalizeDecimal(order.unfilledQuantity),
      margin: toHuman(order.margin),
      ...(isPresent(triggerPrice) && { triggerPrice: toHuman(triggerPrice) }),
      isReduceOnly: order.isReduceOnly,
      isConditional: order.isConditional,
      state: ORDER_STATES[order.state] ?? DerivativeOrderState.unspecified,
      feeRecipient: order.feeRecipient,
      ...(cid && { cid }),
      ...(!EMPTY_HASH.test(txHash) && { txHash }),
      ...(!EMPTY_HASH.test(placedOrderHash) && { placedOrderHash }),
      createdAt: Number(order.createdAt),
      updatedAt: Number(order.updatedAt),
    }
  })

export const toDerivativePosition = (
  position: DerivativePositionV2,
  { quoteDecimals }: QuoteScaling,
): DerivativePosition =>
  decodeIndexerResponse(() => {
    const toHuman = (value: string) =>
      derivativeChainPriceToHuman(value, quoteDecimals)

    return {
      marketId: position.marketId as Hex,
      ticker: position.ticker,
      subaccountId: position.subaccountId as Hex,
      direction: pick(
        DerivativePositionDirection,
        position.direction,
        'position direction',
      ),
      quantity: normalizeDecimal(position.quantity),
      entryPrice: toHuman(position.entryPrice),
      markPrice: toHuman(position.markPrice),
      liquidationPrice: toHuman(position.liquidationPrice),
      margin: toHuman(position.margin),
      updatedAt: Number(position.updatedAt),
    }
  })

export const toDerivativeTrade = (
  trade: DerivativeTradeMessage,
  { quoteDecimals }: QuoteScaling,
): DerivativeTrade =>
  decodeIndexerResponse(() => {
    const { cid, pnl } = trade
    const delta = requireValue(trade.positionDelta, 'trade amounts')
    const executionSide = findName(DerivativeExecutionSide, trade.executionSide)
    const toHuman = (value: string) =>
      derivativeChainPriceToHuman(value, quoteDecimals)

    return {
      tradeId: trade.tradeId,
      orderHash: trade.orderHash,
      marketId: trade.marketId as Hex,
      subaccountId: trade.subaccountId as Hex,
      direction: pick(
        DerivativeOrderSide,
        delta.tradeDirection,
        'trade direction',
      ),
      ...(executionSide && { executionSide }),
      executionType: trade.tradeExecutionType,
      price: toHuman(delta.executionPrice),
      quantity: normalizeDecimal(delta.executionQuantity),
      margin: toHuman(delta.executionMargin),
      fee: toHuman(trade.fee || '0'),
      payout: toHuman(trade.payout || '0'),
      ...(pnl && { pnl: toHuman(pnl) }),
      isLiquidation: trade.isLiquidation,
      feeRecipient: trade.feeRecipient,
      ...(cid && { cid }),
      executedAt: Number(trade.executedAt),
    }
  })

export const toFundingRate = ({
  rate,
  marketId,
  timestamp,
}: FundingRateMessage): FundingRate =>
  decodeIndexerResponse(() => ({
    marketId: marketId as Hex,
    rate: normalizeDecimal(rate),
    timestamp: Number(timestamp),
  }))
