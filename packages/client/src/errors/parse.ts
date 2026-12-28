import * as v from 'valibot'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import {
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  HttpTransportError,
  InjectiveClientError,
  SequenceMismatchError,
} from './base.js'

export type MapGrpcErrorOptions = {
  readonly txHash?: string
}

export const COSMOS_SDK_CODESPACE = 'sdk'
export const SEQUENCE_MISMATCH_CODE = 32

const SEQUENCE_MISMATCH =
  /account sequence mismatch(?:, expected (\d+), got (\d+))?/i

const INCORRECT_SEQUENCE = /incorrect account sequence/i

export const parseUserInput = <Schema extends v.GenericSchema>(
  schema: Schema,
  input: unknown,
): v.InferOutput<Schema> => {
  const result = v.safeParse(schema, input)

  if (result.success) {
    return result.output
  }

  const issues = result.issues.map((issue) => ({
    path: v.getDotPath(issue) ?? '',
    message: issue.message,
  }))

  throw new ValidationError(
    issues
      .map(({ path, message }) => (path ? `${path}: ${message}` : message))
      .join('; '),
    { issues },
  )
}

export const parseSequenceMismatch = (
  rawLog: string,
  options: MapGrpcErrorOptions & { readonly cause?: unknown } = {},
): SequenceMismatchError | undefined => {
  const match = SEQUENCE_MISMATCH.exec(rawLog)

  if (!match && !INCORRECT_SEQUENCE.test(rawLog)) {
    return undefined
  }

  const [, expected, got] = match ?? []

  return new SequenceMismatchError(rawLog, {
    ...options,
    rawLog,
    code: SEQUENCE_MISMATCH_CODE,
    codespace: COSMOS_SDK_CODESPACE,
    expectedSequence: expected === undefined ? undefined : BigInt(expected),
    gotSequence: got === undefined ? undefined : BigInt(got),
  })
}

// `grpc-message` is percent-encoded and the transport passes it on as is.
const decodeGrpcMessage = (message: string): string => {
  try {
    return decodeURIComponent(message)
  } catch {
    return message
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : ''

export const mapGrpcError = (
  error: unknown,
  { txHash }: MapGrpcErrorOptions = {},
): InjectiveClientError => {
  if (error instanceof InjectiveClientError) {
    return error
  }

  if (!(error instanceof RpcError)) {
    const name = errorName(error)
    const options = { cause: error, txHash }

    if (name === 'TimeoutError') {
      return new TimeoutError(errorMessage(error), {
        ...options,
        code: 'DEADLINE_EXCEEDED',
      })
    }

    return new GrpcTransportError(errorMessage(error), {
      ...options,
      code: name === 'AbortError' ? 'CANCELLED' : 'UNKNOWN',
    })
  }

  const message = decodeGrpcMessage(error.message)
  const sequenceMismatch = parseSequenceMismatch(message, {
    txHash,
    cause: error,
  })

  if (sequenceMismatch) {
    return sequenceMismatch
  }

  const ErrorClass =
    error.code === 'DEADLINE_EXCEEDED' ? TimeoutError : GrpcTransportError

  return new ErrorClass(message, {
    txHash,
    cause: error,
    code: error.code,
    status:
      error.cause instanceof HttpTransportError
        ? error.cause.status
        : undefined,
  })
}
