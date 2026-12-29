import {
  SignerError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
} from '../../errors/index.js'

export type SignError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | AutosignNotReadyError

export const SignError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
)
