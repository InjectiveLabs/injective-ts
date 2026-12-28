import { invalid } from '../errors/index.js'

export type ProtoTimestamp = {
  readonly seconds: bigint
  readonly nanos: number
}

export type ProtoDuration = {
  readonly seconds: bigint
  readonly nanos: number
}

const MS_PER_SECOND = 1_000
const NANOS_PER_MS = 1_000_000
const NANOS_PER_SECOND = 1_000_000_000n

/** What `google.protobuf.Timestamp` supports: the years 1 to 9999. */
const MIN_TIMESTAMP_SECONDS = -62_135_596_800n
const MAX_TIMESTAMP_SECONDS = 253_402_300_799n

const toSeconds = (path: string, seconds: bigint | number): bigint => {
  if (typeof seconds === 'number' && !Number.isSafeInteger(seconds)) {
    throw invalid(path, `Expected whole seconds, received ${seconds}`)
  }

  return BigInt(seconds)
}

export const toTimestampProto = (
  dateOrSeconds: Date | bigint | number,
): ProtoTimestamp => {
  const isDate = dateOrSeconds instanceof Date
  const ms = isDate ? dateOrSeconds.getTime() : 0
  const wholeSeconds = isDate ? Math.floor(ms / MS_PER_SECOND) : dateOrSeconds
  const seconds = toSeconds('timestamp', wholeSeconds)

  if (seconds < MIN_TIMESTAMP_SECONDS || seconds > MAX_TIMESTAMP_SECONDS) {
    throw invalid(
      'timestamp',
      `Expected seconds between the years 1 and 9999, received ${seconds}`,
    )
  }

  return {
    seconds,
    nanos: isDate ? (ms - Number(seconds) * MS_PER_SECOND) * NANOS_PER_MS : 0,
  }
}

export const fromTimestampProto = (
  timestamp?: ProtoTimestamp,
): Date | undefined =>
  timestamp &&
  new Date(
    Number(timestamp.seconds) * MS_PER_SECOND +
      Math.floor(timestamp.nanos / NANOS_PER_MS),
  )

const formatNanos = (nanos: number, trailingZeros: RegExp): string => {
  const digits = String(nanos).padStart(9, '0').replace(trailingZeros, '')

  return digits && `.${digits}`
}

const formatProtoNanos = (nanos: number): string =>
  formatNanos(nanos, /(?:000)+$/)

const formatDateTime = ({ seconds }: ProtoTimestamp): string =>
  new Date(Number(seconds) * MS_PER_SECOND).toISOString().slice(0, 19)

/** Proto JSON, as in EIP-712 V2: 0, 3, 6 or 9 fractional digits. */
export const formatProtoTimestamp = (timestamp: ProtoTimestamp): string =>
  `${formatDateTime(timestamp)}${formatProtoNanos(timestamp.nanos)}Z`

/** Amino JSON: Go's `RFC3339Nano`, without trailing zeros. */
export const formatAminoTimestamp = (timestamp: ProtoTimestamp): string =>
  `${formatDateTime(timestamp)}${formatNanos(timestamp.nanos, /0+$/)}Z`

export const toDurationProto = (seconds: bigint | number): ProtoDuration => ({
  seconds: toSeconds('duration', seconds),
  nanos: 0,
})

/** Proto JSON, as in EIP-712 V2, e.g. `86400s` or `1.500s`. */
export const formatProtoDuration = ({
  nanos,
  seconds,
}: ProtoDuration): string => {
  const isNegative = seconds < 0n || nanos < 0
  const wholeSeconds = isNegative ? -seconds : seconds

  return `${isNegative ? '-' : ''}${wholeSeconds}${formatProtoNanos(Math.abs(nanos))}s`
}

/** Amino JSON: the nanoseconds, e.g. `86400000000000` for a day. */
export const formatAminoDuration = ({
  nanos,
  seconds,
}: ProtoDuration): string =>
  (seconds * NANOS_PER_SECOND + BigInt(nanos)).toString()
