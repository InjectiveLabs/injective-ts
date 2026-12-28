import {
  ChainError,
  SignerError,
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'

export type TxWriteError =
  | ChainError
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | SequenceMismatchError
  | AmbiguousBroadcastError
  | UnexpectedResponseError

export const TxWriteError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
)
