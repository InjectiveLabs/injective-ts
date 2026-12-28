import { assertTxOptions } from '../schemas.js'
import { validateMsgBatch } from './schemas.js'
import { simulateTransaction } from '../../tx/index.js'
import {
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
  AutosignIneligibleError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { TxMsgs } from './schemas.js'
import type { TxContext } from '../../tx/index.js'
import type { SimulateTxResult, SimulateTxOptions } from '../../types/index.js'

export type SimulateError =
  | SignerError
  | TimeoutError
  | AutosignError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | SequenceMismatchError
  | AutosignNotReadyError
  | AutosignIneligibleError
  | UnexpectedResponseError

export const SimulateError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  SequenceMismatchError,
  AutosignNotReadyError,
  AutosignIneligibleError,
  UnexpectedResponseError,
)

/**
 * Estimates the gas and the fee of the messages in one transaction, without
 * signing it. Messages that would fail are a `GrpcTransportError`.
 *
 * @example
 * ```ts
 * const { fee, gasLimit } = await simulate(client, [msg1, msg2])
 * ```
 *
 * @throws {@link SimulateError}
 */
export const simulate = async (
  context: TxContext,
  msgs: TxMsgs,
  options?: SimulateTxOptions,
): Promise<SimulateTxResult> => {
  const batch = validateMsgBatch(msgs)

  assertTxOptions(options)

  return simulateTransaction(context, batch, options)
}
