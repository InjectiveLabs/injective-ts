import { emit, createRun } from './run.js'
import { notify } from '../transport/index.js'
import { submitTransaction } from './submit.js'
import { normalizeAddress } from '../encoding/address.js'
import { simulate, resolveGasPrice } from './estimate.js'
import { confirmInclusion, createBroadcastHandle } from './broadcast.js'
import { TxStage, ConfirmMode, CLIENT_INTERNAL } from '../types/index.js'
import {
  adjustGas,
  createFee,
  DEFAULT_GAS_LIMIT,
  DEFAULT_GAS_PRICE,
} from './gas.js'
import {
  resolvePayer,
  resolveFeeMode,
  validateFeeMode,
  validatePresignedTerms,
} from './fee-mode.js'
import type { TxContext } from './run.js'
import type {
  TxRoute,
  RoutedTx,
  TxReceipt,
  EncodedMsg,
  BroadcastHandle,
  WaitForTxOptions,
  ExecuteTxOptions,
  SimulateTxResult,
  SimulateTxOptions,
} from '../types/index.js'

export type { TxContext, TxInternals } from './run.js'
export {
  fetchTxReceipt,
  waitForTransaction,
  broadcastRawTransaction,
} from './broadcast.js'

type TxRequest<Options> = [
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options?: Options,
]

const resolveRoute = async (
  ...[context, msgs, options = {}]: TxRequest<ExecuteTxOptions>
): Promise<RoutedTx> => {
  const { txRouter, ...internals } = context[CLIENT_INTERNAL]
  const route: TxRoute = {
    msgs,
    options,
    context: { [CLIENT_INTERNAL]: internals },
  }

  return txRouter?.(route) ?? route
}

export const simulateTransaction = async (
  ...request: TxRequest<SimulateTxOptions>
): Promise<SimulateTxResult> => {
  const { context, msgs, options } = await resolveRoute(...request)
  const run = await createRun(context, msgs, options)
  const feeMode = options.feeMode ?? context[CLIENT_INTERNAL].feeMode

  validateFeeMode(run, feeMode)

  const granter =
    feeMode.type === 'feeGrant' && feeMode.granter
      ? normalizeAddress(feeMode.granter)
      : undefined
  const payer =
    feeMode.type === 'feeGrant' ? undefined : await resolvePayer(run, feeMode)
  const parties = { granter, payer: payer?.address }
  const isGrantPending = feeMode.type === 'feeGrant' && !granter
  const [price, { gasUsed, gasWanted }] = await Promise.all([
    resolveGasPrice(run),
    simulate(
      run,
      createFee(
        DEFAULT_GAS_LIMIT,
        isGrantPending ? 0n : DEFAULT_GAS_PRICE,
        parties,
      ),
      payer,
    ),
  ])
  const gasLimit =
    options.gas?.limit ?? adjustGas(gasUsed, options.gas?.adjustment)

  return {
    gasUsed,
    gasWanted,
    gasLimit,
    fee: createFee(gasLimit, price, parties),
  }
}

export function executeTransaction(
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
export function executeTransaction(
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
export function executeTransaction(
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function executeTransaction(
  ...request: TxRequest<ExecuteTxOptions>
): Promise<TxReceipt | BroadcastHandle> {
  const { context, msgs, options, onOutcome } = await resolveRoute(...request)

  try {
    const { confirm, headers, signal, timeout, pollIntervalMs } = options
    const run = await createRun(context, msgs, options)
    const feeMode = options.feeMode ?? context[CLIENT_INTERNAL].feeMode

    validateFeeMode(run, feeMode)
    validatePresignedTerms(run, feeMode)

    const txHash = await submitTransaction(
      run,
      await resolveFeeMode(run, feeMode),
    )

    emit(run, { stage: TxStage.broadcast, txHash })

    const handle = createBroadcastHandle(context, txHash, {
      headers,
      pollIntervalMs,
    })
    const waitForInclusion = async (
      waitOptions?: WaitForTxOptions,
    ): Promise<TxReceipt> => {
      const receipt = await handle.waitForInclusion(waitOptions)

      emit(run, { stage: TxStage.included, txHash })

      return receipt
    }

    if (confirm === ConfirmMode.broadcast) {
      notify(onOutcome, 'accepted')

      return { txHash, waitForInclusion }
    }

    const receipt = await confirmInclusion(
      { txHash, waitForInclusion },
      { signal, timeout },
    )

    notify(onOutcome, 'accepted')

    return receipt
  } catch (error) {
    notify(onOutcome, 'failed', error)

    throw error
  }
}
