import {
  parseUnits,
  formatUnits,
  RoundingMode,
  normalizeDecimalString,
} from './decimal.js'
import {
  invalid,
  ChainError,
  ValidationError,
  GrpcTransportError,
} from '../errors/index.js'

const DEC_PRECISION = 18

const EXCHANGE_CODESPACE = 'exchange'
const INVALID_PRICE_CODE = 16
const INVALID_QUANTITY_CODE = 17

const TICK_SIZE_MISMATCH =
  /must be a multiple of the minimum (price|quantity) tick size/i

export type OrderType = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10

/** The numbers that the chain uses for the types of orders. */
export const OrderType = {
  buy: 1,
  sell: 2,
  stopBuy: 3,
  stopSell: 4,
  takeBuy: 5,
  takeSell: 6,
  buyPostOnly: 7,
  sellPostOnly: 8,
  buyAtomic: 9,
  sellAtomic: 10,
} as const satisfies Record<string, OrderType>

export type OrderTypeName =
  | 'BUY'
  | 'SELL'
  | 'STOP_BUY'
  | 'STOP_SELL'
  | 'TAKE_BUY'
  | 'TAKE_SELL'
  | 'BUY_PO'
  | 'SELL_PO'
  | 'BUY_ATOMIC'
  | 'SELL_ATOMIC'

export const ORDER_TYPE_NAMES = {
  1: 'BUY',
  2: 'SELL',
  3: 'STOP_BUY',
  4: 'STOP_SELL',
  5: 'TAKE_BUY',
  6: 'TAKE_SELL',
  7: 'BUY_PO',
  8: 'SELL_PO',
  9: 'BUY_ATOMIC',
  10: 'SELL_ATOMIC',
} as const satisfies Record<OrderType, OrderTypeName>

export type DerivativeMarginParams = {
  /** Human-readable, in the quote token. */
  readonly price: string
  /** Human-readable, in contracts. */
  readonly quantity: string
  /** E.g. `'5'`. */
  readonly leverage: string
  /** Reduce-only orders have no margin. Defaults to `false`. */
  readonly reduceOnly?: boolean
}

/**
 * The integer that the wire has for a Cosmos `Dec`.
 *
 * @example
 * ```ts
 * toV2DecWire('25.5') // '25500000000000000000'
 * ```
 */
export const toV2DecWire = (human: string): string =>
  parseUnits(human, DEC_PRECISION).toString()

/**
 * The proto JSON of the integer that the wire has for a Cosmos `Dec`.
 *
 * @example
 * ```ts
 * toV2DecProtoJson('25500000000000000000') // '25.500000000000000000'
 * ```
 */
export const toV2DecProtoJson = (wireInt: string): string => {
  if (!/^-?\d+$/.test(wireInt)) {
    throw new ValidationError(`Invalid integer: "${wireInt}"`)
  }

  const [whole = '', fraction = ''] = formatUnits(
    BigInt(wireInt),
    DEC_PRECISION,
  ).split('.')

  return `${whole}.${fraction.padEnd(DEC_PRECISION, '0')}`
}

export const shiftDecimalString = (value: string, shift: number): string => {
  if (!Number.isSafeInteger(shift)) {
    throw new ValidationError(`Invalid decimal shift: ${shift}`)
  }

  const normalized = normalizeDecimalString(value)
  const sign = normalized.startsWith('-') ? '-' : ''
  const [whole = '', fraction = ''] = normalized.slice(sign.length).split('.')
  const digits = whole + fraction
  const wholeLength = Math.max(whole.length + shift, 0)
  const fractionLength = Math.max(fraction.length - shift, 0)

  return normalizeDecimalString(
    [
      `${sign}${digits.slice(0, wholeLength).padEnd(wholeLength, '0')}`,
      digits.slice(wholeLength).padStart(fractionLength, '0'),
    ].join('.'),
  )
}

/**
 * Converts the price of a spot market from chain units to the quote token.
 *
 * @example
 * ```ts
 * spotChainPriceToHuman('0.0000000000255', 18, 6) // '25.5'
 * ```
 */
export const spotChainPriceToHuman = (
  chainPrice: string,
  baseDecimals: number,
  quoteDecimals: number,
): string => shiftDecimalString(chainPrice, baseDecimals - quoteDecimals)

/**
 * Converts the quantity of a spot market from chain units to the base token.
 *
 * @example
 * ```ts
 * spotChainQuantityToHuman('1000000000000000', 18) // '0.001'
 * ```
 */
export const spotChainQuantityToHuman = (
  chainQuantity: string,
  baseDecimals: number,
): string => shiftDecimalString(chainQuantity, -baseDecimals)

/**
 * Converts the price of a derivative market from chain units to the quote
 * token.
 *
 * @example
 * ```ts
 * derivativeChainPriceToHuman('25500000', 6) // '25.5'
 * ```
 */
export const derivativeChainPriceToHuman = (
  chainPrice: string,
  quoteDecimals: number,
): string => shiftDecimalString(chainPrice, -quoteDecimals)

/**
 * Converts a margin, a notional or a deposit from chain units to the quote
 * token.
 *
 * @example
 * ```ts
 * chainQuoteToHuman('1500000', 6) // '1.5'
 * ```
 */
export const chainQuoteToHuman = (
  chainQuote: string,
  quoteDecimals: number,
): string => shiftDecimalString(chainQuote, -quoteDecimals)

const parsePositive = (
  value: string,
  field: string,
  rounding: RoundingMode = RoundingMode.exact,
): bigint => {
  const units = parseUnits(value, DEC_PRECISION, { rounding })

  if (units <= 0n) {
    throw invalid(field, `Expected a positive number, received "${value}"`)
  }

  return units
}

/**
 * The closest multiple of the tick size that is not above the value. For the
 * price of a buy order, and for quantities.
 *
 * @example
 * ```ts
 * roundDownToTick('25.5678', '0.01') // '25.56'
 * ```
 *
 * @throws `ValidationError` when the value is below one tick
 */
export const roundDownToTick = (
  humanValue: string,
  humanTickSize: string,
): string => {
  const tickUnits = parsePositive(humanTickSize, 'tickSize')
  const units = parseUnits(humanValue, DEC_PRECISION, {
    rounding: RoundingMode.down,
  })
  const rounded = units - (units % tickUnits)

  if (rounded <= 0n) {
    throw new ValidationError(
      `"${humanValue}" is below the minimum tick size ${humanTickSize}`,
    )
  }

  return formatUnits(rounded, DEC_PRECISION)
}

/**
 * The closest multiple of the tick size that is not below the value. For the
 * price of a sell order, which must not sell for less.
 *
 * @example
 * ```ts
 * roundUpToTick('25.5612', '0.01') // '25.57'
 * ```
 *
 * @throws `ValidationError` when the value is not above zero
 */
export const roundUpToTick = (
  humanValue: string,
  humanTickSize: string,
): string => {
  const tickUnits = parsePositive(humanTickSize, 'tickSize')
  const units = parsePositive(humanValue, 'value', RoundingMode.up)
  const ticks = (units + tickUnits - 1n) / tickUnits

  return formatUnits(ticks * tickUnits, DEC_PRECISION)
}

/**
 * Checks that a value is a positive multiple of the tick size, like the chain
 * does.
 *
 * @throws `ValidationError` with `field` as its path
 */
export const assertTickMultiple = (
  humanValue: string,
  humanTickSize: string,
  field: string,
): void => {
  const tickUnits = parsePositive(humanTickSize, 'tickSize')
  const units = parsePositive(humanValue, field)

  if (units % tickUnits !== 0n) {
    throw invalid(
      field,
      `"${humanValue}" is not a multiple of the tick size ${humanTickSize}`,
    )
  }
}

/**
 * The margin of an order with the given leverage. The last digit is rounded up,
 * because the chain rejects a margin below the initial margin ratio.
 *
 * @example
 * ```ts
 * calculateDerivativeMargin({
 *   price: '25.5',
 *   quantity: '10',
 *   leverage: '5',
 * }) // '51'
 * ```
 */
export const calculateDerivativeMargin = ({
  price,
  quantity,
  leverage,
  reduceOnly = false,
}: DerivativeMarginParams): string => {
  if (reduceOnly) {
    return '0'
  }

  const divisor = parsePositive(leverage, 'leverage')
  const notional =
    parsePositive(price, 'price') * parsePositive(quantity, 'quantity')

  return formatUnits((notional + divisor - 1n) / divisor, DEC_PRECISION)
}

/**
 * Whether the chain rejected an order because of the tick sizes of its market.
 * A simulation fails with a gRPC error, which has no ABCI code.
 */
export const isTickSizeMismatchError = (error: unknown): boolean => {
  if (error instanceof GrpcTransportError) {
    return TICK_SIZE_MISMATCH.test(error.message)
  }

  return (
    error instanceof ChainError &&
    error.codespace === EXCHANGE_CODESPACE &&
    (error.code === INVALID_PRICE_CODE ||
      error.code === INVALID_QUANTITY_CODE) &&
    TICK_SIZE_MISMATCH.test(`${error.message}\n${error.rawLog}`)
  )
}
