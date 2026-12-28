export type InjectiveClientErrorOptions = {
  readonly cause?: unknown
  /** ABCI result code (number) or gRPC status name (string). */
  readonly code?: string | number
  readonly codespace?: string
  readonly txHash?: string
  /** HTTP status, when the failure came from the HTTP layer. */
  readonly status?: number
}

export type ValidationIssue = {
  /** Dotted path of the invalid value. Empty for the input itself. */
  readonly path: string
  readonly message: string
}

export type ValidationErrorOptions = InjectiveClientErrorOptions & {
  readonly issues?: readonly ValidationIssue[]
}

export type ChainErrorOptions = InjectiveClientErrorOptions & {
  readonly rawLog?: string
}

export type SequenceMismatchErrorOptions = ChainErrorOptions & {
  readonly expectedSequence?: bigint
  readonly gotSequence?: bigint
}

export type AutosignVaultErrorOptions = InjectiveClientErrorOptions & {
  readonly isCorrupt?: boolean
}

type SignerErrorName = 'SignerError' | 'UserRejectedError'

type TransportErrorName =
  | 'StreamError'
  | 'TimeoutError'
  | 'TransportError'
  | 'GrpcTransportError'
  | 'HttpTransportError'

type ChainErrorName = 'ChainError' | 'SequenceMismatchError'

type AutosignErrorName =
  | 'AutosignError'
  | 'AutosignVaultError'
  | 'AutosignNotReadyError'
  | 'AutosignIneligibleError'

/** Base class of every error thrown by the client. */
export class InjectiveClientError extends Error {
  override readonly name: string = 'InjectiveClientError'
  readonly code?: string | number
  readonly codespace?: string
  readonly txHash?: string
  readonly status?: number

  constructor(message: string, options: InjectiveClientErrorOptions = {}) {
    super(message, 'cause' in options ? { cause: options.cause } : undefined)

    this.code = options.code
    this.codespace = options.codespace
    this.txHash = options.txHash
    this.status = options.status
  }
}

/** The input is invalid. Nothing was sent. */
export class ValidationError extends InjectiveClientError {
  override readonly name = 'ValidationError' as const
  readonly issues: readonly ValidationIssue[]

  constructor(message: string, options: ValidationErrorOptions = {}) {
    super(message, options)

    this.issues = options.issues ?? [{ path: '', message }]
  }
}

export const invalid = (
  path: string,
  message: string,
  cause?: unknown,
): ValidationError =>
  new ValidationError(message, {
    issues: [{ path, message }],
    ...(cause !== undefined && { cause }),
  })

/** The signer failed to produce an account or a signature. */
export class SignerError extends InjectiveClientError {
  override readonly name: SignerErrorName = 'SignerError'
}

/** The user declined the request in their wallet. */
export class UserRejectedError extends SignerError {
  override readonly name = 'UserRejectedError' as const
}

/** The request did not complete because of the network or the server. */
export class TransportError extends InjectiveClientError {
  override readonly name: TransportErrorName = 'TransportError'
}

/** The server answered with a non-2xx HTTP status. */
export class HttpTransportError extends TransportError {
  override readonly name = 'HttpTransportError' as const
}

/** The call failed with a gRPC status, kept in `code`. */
export class GrpcTransportError extends TransportError {
  override readonly name = 'GrpcTransportError' as const
}

/** A subscription ended unexpectedly. */
export class StreamError extends TransportError {
  override readonly name = 'StreamError' as const
}

/** The request exceeded its deadline. */
export class TimeoutError extends TransportError {
  override readonly name = 'TimeoutError' as const
}

/** The server answered with something that the client does not support. */
export class UnexpectedResponseError extends InjectiveClientError {
  override readonly name = 'UnexpectedResponseError' as const
}

/** The chain rejected the transaction. */
export class ChainError extends InjectiveClientError {
  override readonly name: ChainErrorName = 'ChainError'
  readonly rawLog?: string

  constructor(message: string, options: ChainErrorOptions = {}) {
    super(message, options)

    this.rawLog = options.rawLog
  }
}

/** The transaction was signed with a stale or a future account sequence. */
export class SequenceMismatchError extends ChainError {
  override readonly name = 'SequenceMismatchError' as const
  readonly expectedSequence?: bigint
  readonly gotSequence?: bigint

  constructor(message: string, options: SequenceMismatchErrorOptions = {}) {
    super(message, options)

    this.expectedSequence = options.expectedSequence
    this.gotSequence = options.gotSequence
  }
}

/**
 * The transaction was sent, but what became of it is unknown: the response was
 * lost, or it was not seen in a block in time. Look up `txHash`, which is absent
 * only when it was never known, before sending again.
 *
 * Not a `TransportError`, so that code retrying those can't send twice.
 */
export class AmbiguousBroadcastError extends InjectiveClientError {
  override readonly name = 'AmbiguousBroadcastError' as const
}

export class AutosignError extends InjectiveClientError {
  override readonly name: AutosignErrorName = 'AutosignError'
}

/** There is no usable session key or on-chain grant. */
export class AutosignNotReadyError extends AutosignError {
  override readonly name = 'AutosignNotReadyError' as const
}

/** The active grants do not cover the message. */
export class AutosignIneligibleError extends AutosignError {
  override readonly name = 'AutosignIneligibleError' as const
}

/** The session key could not be read from or written to the vault. */
export class AutosignVaultError extends AutosignError {
  override readonly name = 'AutosignVaultError' as const
  /**
   * Whether there is a stored key that can never be used, unlike a failure that
   * may go away.
   */
  readonly isCorrupt: boolean

  constructor(message: string, options: AutosignVaultErrorOptions = {}) {
    super(message, options)

    this.isCorrupt = options.isCorrupt ?? false
  }
}
