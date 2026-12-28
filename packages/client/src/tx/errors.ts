import {
  ChainError,
  SignerError,
  TimeoutError,
  AutosignError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
  UnexpectedResponseError,
} from '../errors/index.js'

export type TxWriteError =
  | ChainError
  | SignerError
  | TimeoutError
  | AutosignError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | SequenceMismatchError
  | AutosignNotReadyError
  | AmbiguousBroadcastError
  | AutosignIneligibleError
  | UnexpectedResponseError

export const TxWriteError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  SignerError,
  TimeoutError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
  UnexpectedResponseError,
)
