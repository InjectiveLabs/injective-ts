import {
  SignerError,
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'

export type PrepareOrderError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | UnexpectedResponseError

export const PrepareOrderError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  UnexpectedResponseError,
)

export type PrepareOffchainError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError

export const PrepareOffchainError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
)
