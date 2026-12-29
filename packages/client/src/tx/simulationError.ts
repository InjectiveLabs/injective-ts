import { RpcError } from '@protobuf-ts/runtime-rpc'
import { ScalarType, MessageType, base64decode } from '@protobuf-ts/runtime'
import { Any } from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import { LENIENT_TEXT } from '../transport/index.js'
import { ChainError, GrpcTransportError } from '../errors/index.js'

export type AbciCode = {
  readonly code: number
  readonly codespace: string
}

const STATUS_DETAILS = 'grpc-status-details-bin'
const ERROR_INFO = 'type.googleapis.com/google.rpc.ErrorInfo'
export const MESSAGE_FAILURE = /failed to execute message; message index: \d+/

const createStatusType = () =>
  new MessageType<{ details: Any[] }>('google.rpc.Status', [
    { no: 3, name: 'details', kind: 'message', repeat: 1, T: () => Any },
  ])

const createErrorInfoType = () =>
  new MessageType<{ metadata: Record<string, string> }>(
    'google.rpc.ErrorInfo',
    [
      {
        no: 3,
        kind: 'map',
        name: 'metadata',
        K: ScalarType.STRING,
        V: { kind: 'scalar', T: ScalarType.STRING },
      },
    ],
  )

const decodeAbciCode = (statusDetails: string): AbciCode | undefined => {
  const { details } = createStatusType().fromBinary(
    base64decode(statusDetails),
    LENIENT_TEXT,
  )
  const info = details.find(({ typeUrl }) => typeUrl === ERROR_INFO)

  if (!info) {
    return undefined
  }

  const { ABCICode, Codespace } = createErrorInfoType().fromBinary(
    info.value,
    LENIENT_TEXT,
  ).metadata
  const code = Number(ABCICode)

  return Codespace && Number.isSafeInteger(code) && code > 0
    ? { code, codespace: Codespace }
    : undefined
}

export const findAbciCode = (error: unknown): AbciCode | undefined => {
  if (!(error instanceof RpcError)) {
    return undefined
  }

  const statusDetails = error.meta[STATUS_DETAILS]

  try {
    return statusDetails ? decodeAbciCode(String(statusDetails)) : undefined
  } catch {
    return undefined
  }
}

/**
 * Tells a transaction that the chain rejected from a request that failed. Nodes
 * that send no code only reveal it when a message fails, by the text.
 */
export const toSimulationError = (error: unknown): unknown => {
  if (!(error instanceof GrpcTransportError) || error.code !== 'UNKNOWN') {
    return error
  }

  const { cause, message } = error
  const abciCode = findAbciCode(cause)

  return abciCode || MESSAGE_FAILURE.test(message)
    ? new ChainError(message, { ...abciCode, cause: error, rawLog: message })
    : error
}
