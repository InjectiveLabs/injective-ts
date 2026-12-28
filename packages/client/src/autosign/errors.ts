import { TxWriteError } from '../tx/errors.js'
import { PrepareRevokeAuthorizationError } from '../actions/authz/index.js'
import {
  SignerError,
  TimeoutError,
  AutosignError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AutosignNotReadyError,
  UnexpectedResponseError,
} from '../errors/index.js'

export type GetSessionAddressError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError

export const GetSessionAddressError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
)

export type ClearLocalKeyError = GetSessionAddressError

export const ClearLocalKeyError = GetSessionAddressError

export type DeriveKeyError =
  | SignerError
  | AutosignError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError

export const DeriveKeyError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
)

export type StatusError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | UnexpectedResponseError

export const StatusError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  UnexpectedResponseError,
)

export type PlanGrantsError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AutosignNotReadyError
  | UnexpectedResponseError

export const PlanGrantsError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AutosignNotReadyError,
  UnexpectedResponseError,
)

export type PrepareRevokesError = PrepareRevokeAuthorizationError

export const PrepareRevokesError = PrepareRevokeAuthorizationError

export type GrantError = TxWriteError

export const GrantError = TxWriteError

export type SetupError = TxWriteError

export const SetupError = TxWriteError

export type RenewError = TxWriteError

export const RenewError = TxWriteError

export type RevokeError = TxWriteError

export const RevokeError = TxWriteError
