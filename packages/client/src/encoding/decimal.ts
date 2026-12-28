import { ValidationError } from '../errors/index.js'

export type RoundingMode = 'exact' | 'down' | 'up' | 'half-up'

export const RoundingMode = {
  /** Throws instead of losing digits. */
  exact: 'exact',
  /** Towards zero. */
  down: 'down',
  /** Away from zero. */
  up: 'up',
  /** To the nearest unit, ties away from zero. */
  halfUp: 'half-up',
} as const

export type ParseUnitsOptions = {
  /** What to do with digits that do not fit. Defaults to `exact`. */
  readonly rounding?: RoundingMode
}

type DecimalParts = {
  readonly isNegative: boolean
  readonly whole: string
  readonly fraction: string
}

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?$/

// A regex anchored at the end is quadratic on long runs of zeros.
const trimTrailingZeros = (digits: string): string => {
  let end = digits.length

  while (digits[end - 1] === '0') {
    end--
  }

  return digits.slice(0, end)
}

const parseDecimal = (value: string): DecimalParts => {
  const [, sign, whole = '', fraction = ''] = DECIMAL.exec(value) ?? []

  if (whole === '' && fraction === '') {
    throw new ValidationError(`Invalid decimal number: "${value}"`)
  }

  return {
    isNegative: sign === '-',
    whole: whole.replace(/^0+/, ''),
    fraction: trimTrailingZeros(fraction),
  }
}

const joinDecimal = ({ isNegative, whole, fraction }: DecimalParts): string => {
  const digits = `${whole || '0'}${fraction && `.${fraction}`}`

  return isNegative && digits !== '0' ? `-${digits}` : digits
}

const assertDecimals = (decimals: number): void => {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new ValidationError(`Invalid number of decimals: ${decimals}`)
  }
}

const shouldRoundUp = (rest: string, rounding: RoundingMode): boolean =>
  rest !== '' &&
  (rounding === 'up' || (rounding === 'half-up' && rest.charAt(0) >= '5'))

/**
 * Converts a human-readable amount to base units.
 *
 * @example
 * ```ts
 * parseUnits('1.5', 18) // 1500000000000000000n
 * ```
 */
export const parseUnits = (
  value: string,
  decimals: number,
  { rounding = 'exact' }: ParseUnitsOptions = {},
): bigint => {
  assertDecimals(decimals)

  const { isNegative, whole, fraction } = parseDecimal(value)
  const rest = fraction.slice(decimals)

  if (rest !== '' && rounding === 'exact') {
    throw new ValidationError(`"${value}" has more than ${decimals} decimals`)
  }

  const units =
    BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, '0')) +
    (shouldRoundUp(rest, rounding) ? 1n : 0n)

  return isNegative ? -units : units
}

/**
 * Converts base units to a human-readable amount, without trailing zeros.
 *
 * @example
 * ```ts
 * formatUnits(1500000000000000000n, 18) // '1.5'
 * ```
 */
export const formatUnits = (value: bigint, decimals: number): string => {
  assertDecimals(decimals)

  const isNegative = value < 0n
  const digits = (isNegative ? -value : value)
    .toString()
    .padStart(decimals + 1, '0')
  const wholeLength = digits.length - decimals

  return joinDecimal({
    isNegative,
    whole: digits.slice(0, wholeLength),
    fraction: trimTrailingZeros(digits.slice(wholeLength)),
  })
}

/** Removes redundant signs and zeros, e.g. `+01.50` becomes `1.5`. */
export const normalizeDecimalString = (value: string): string =>
  joinDecimal(parseDecimal(value))
