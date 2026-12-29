import { TxWriteError } from '../tx/errors.js'
import { SignError } from '../actions/signer/errors.js'
import { PrepareRevokeAuthorizationError } from '../actions/authz/index.js'
import {
  SignerError,
  TimeoutError,
  AutosignError,
  FeeGrantError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  UnexpectedResponseError,
} from '../errors/index.js'

export type GetSessionAddressError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError

export const GetSessionAddressError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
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
  | AccountMismatchError

export const DeriveKeyError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
)

export type StatusError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | UnexpectedResponseError

export const StatusError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  UnexpectedResponseError,
)

export type PlanGrantsError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | AutosignNotReadyError
  | UnexpectedResponseError

export const PlanGrantsError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  UnexpectedResponseError,
)

export type WarmUpError =
  | SignerError
  | TimeoutError
  | FeeGrantError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | AutosignNotReadyError
  | UnexpectedResponseError

export const WarmUpError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  FeeGrantError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  UnexpectedResponseError,
)

export type GetSessionSignerError = SignError

export const GetSessionSignerError = SignError

/** Of the signer that `getSessionSigner` resolves with. */
export type SessionSignError = SignError

export const SessionSignError = SignError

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
