import {
  ChainError,
  SignerError,
  TimeoutError,
  FeeGrantError,
  AutosignError,
  makeErrorGuard,
  ValidationError,
  WrongChainError,
  MempoolFullError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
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
  | FeeGrantError
  | AutosignError
  | ValidationError
  | WrongChainError
  | MempoolFullError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | SequenceMismatchError
  | AutosignNotReadyError
  | AmbiguousBroadcastError
  | AutosignIneligibleError
  | UnexpectedResponseError

export const TxWriteError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  SignerError,
  TimeoutError,
  FeeGrantError,
  AutosignError,
  ValidationError,
  WrongChainError,
  MempoolFullError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
  UnexpectedResponseError,
)
