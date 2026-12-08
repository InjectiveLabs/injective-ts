import type { ErrorCode, ErrorContextCode } from './codes.js'

export type ErrorContextMetadata = Record<
  string,
  string | number | boolean | undefined
> & {
  /**
   * True for a transport-level failure for which no response was available,
   * typically a failed connection. Best effort: a fetch `TypeError` from a bad
   * URL or a faulty custom fetch is also marked. The request may still have
   * reached the server, so this is not a signal that retrying is safe.
   * Timeouts and cancellations are not marked.
   */
  networkError?: boolean
}

export const HttpRequestMethod = {
  Get: 'GET',
  Post: 'POST',
  Options: 'OPTIONS',
} as const

export type HttpRequestMethod =
  (typeof HttpRequestMethod)[keyof typeof HttpRequestMethod]

export const ErrorType = {
  Unspecified: 'unspecified',
  ChainError: 'chain-error',
  ExecutionError: 'execution-error',
  NotFoundError: 'not-found-error',
  ValidationError: 'validation-error',
  WalletError: 'wallet-error',
  WalletNotInstalledError: 'wallet-not-installed-error',
  GrpcUnaryRequest: 'grpc-unary-request',
  HttpRequest: 'http-request',
  Web3: 'web3',
  Web3Gateway: 'web3-gateway',
} as const

export type ErrorType = (typeof ErrorType)[keyof typeof ErrorType]

export interface ErrorContext {
  code?: ErrorCode
  type?: ErrorType

  /**
   * Additional context needed for the exception
   */
  context?: string

  /**
   * Where is the exception thrown
   */
  contextModule?: string

  /**
   * Needed when we get a code error from a Http/Grpc Request
   * and we need to specify the error code for the particular message
   * for example why the transaction has failed
   * */
  contextCode?: ErrorContextCode

  /**
   * Structured diagnostics for observability. This is intentionally separate
   * from context so consumers can keep relying on stable context strings.
   */
  metadata?: ErrorContextMetadata

  /**
   * If true, skip parsing the error message and use the raw message
   * Useful when you want to preserve the original error message without
   * any transformation or mapping
   */
  skipParsing?: boolean
}

export interface Exception {
  /**
   * The type of the Error
   */
  type: ErrorType

  /**
   * Error specific code (HttpStatus, GrpcStatus, etc)
   */
  code: ErrorCode

  /**
   * The name of the error (the name of the instance of the Exception)
   */
  name: string

  /**
   * Providing more context as to where the exception was thrown
   * (ex: on-chain module, etc)
   */
  contextModule?: string

  /**
   * Providing more context as to why the exception was thrown
   * (ex: on-chain error code, etc)
   */
  contextCode?: ErrorContextCode

  /**
   * Structured diagnostics for observability.
   */
  metadata?: ErrorContextMetadata

  /**
   * Parsed message of the exception
   */
  message: string

  /**
   * The original stack of the error
   */
  stack?: string

  /**
   * The original message of the error
   */
  originalMessage: string

  parse?(): void

  parseError(error: Error): void

  parseContext(context?: ErrorContext): void

  setType(type: ErrorType): void

  setCode(code: ErrorCode): void

  setStack(stack: string): void

  setName(name: string): void

  setMessage(message: string): void

  setContextModule(contextModule: string): void

  toOriginalError(): Error

  toError(): Error

  toString(): string
}
