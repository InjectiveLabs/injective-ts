import { emit, createRun } from './run.js'
import { missingSession } from './session.js'
import { notify } from '../transport/index.js'
import { submitTransaction } from './submit.js'
import { normalizeAddress } from '../encoding/address.js'
import { simulate, resolveGasPrice } from './estimate.js'
import { confirmInclusion, createBroadcastHandle } from './broadcast.js'
import { resolvePayer, validateFeeMode, validateFeeTerms } from './fee-mode.js'
import {
  TxStage,
  SignWith,
  ConfirmMode,
  CLIENT_INTERNAL,
} from '../types/index.js'
import {
  adjustGas,
  createFee,
  DEFAULT_GAS_LIMIT,
  DEFAULT_GAS_PRICE,
} from './gas.js'
import {
  ChainError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { Submission } from './submit.js'
import type { TxRun, TxContext } from './run.js'
import type {
  TxRoute,
  RoutedTx,
  TxReceipt,
  EncodedMsg,
  BroadcastHandle,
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
  [context, msgs, options = {}]: TxRequest<ExecuteTxOptions>,
  kind?: Pick<TxRoute, 'isSimulation'>,
): Promise<RoutedTx> => {
  const { txRouter, ...internals } = context[CLIENT_INTERNAL]

  if (!txRouter && options.signWith === SignWith.session) {
    throw missingSession()
  }

  const route: TxRoute = {
    ...kind,
    msgs,
    options,
    context: { [CLIENT_INTERNAL]: internals },
  }

  return txRouter?.(route) ?? route
}

export const simulateTransaction = async (
  ...request: TxRequest<SimulateTxOptions>
): Promise<SimulateTxResult> => {
  const { context, msgs, options } = await resolveRoute(request, {
    isSimulation: true,
  })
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

type Submit = (run: TxRun, context: TxContext) => Promise<Submission>

const submitMsgs: Submit = async (run, context) => {
  const feeMode = run.options.feeMode ?? context[CLIENT_INTERNAL].feeMode

  validateFeeMode(run, feeMode)
  validateFeeTerms({ ...run, signer: run.account.signer }, feeMode)

  return submitTransaction(run, feeMode)
}

const submitAndNotify = async (
  submit: () => Promise<Submission>,
  onBroadcast: RoutedTx['onBroadcast'],
): Promise<Submission> => {
  try {
    const submission = await submit()

    notify(onBroadcast)

    return submission
  } catch (error) {
    if (
      error instanceof AmbiguousBroadcastError ||
      error instanceof UnexpectedResponseError
    ) {
      notify(onBroadcast)
    }

    throw error
  }
}

export const trackInclusion = (
  context: TxContext,
  run: TxRun,
  { txHash, onSettled }: { txHash: string; onSettled?: () => void },
): BroadcastHandle => {
  const { headers, pollIntervalMs } = run.options
  const handle = createBroadcastHandle(context, txHash, {
    headers,
    pollIntervalMs,
  })

  emit(run, { stage: TxStage.broadcast, txHash })

  return {
    txHash,
    waitForInclusion: async (options) => {
      try {
        const receipt = await handle.waitForInclusion(options)

        notify(onSettled)
        emit(run, { stage: TxStage.included, txHash })

        return receipt
      } catch (error) {
        if (error instanceof ChainError) {
          notify(onSettled)
        }

        throw error
      }
    },
  }
}

export const executeRouted = async (
  request: TxRequest<ExecuteTxOptions>,
  submit: Submit,
): Promise<TxReceipt | BroadcastHandle> => {
  const { context, msgs, options, isSession, ...listeners } =
    await resolveRoute(request)
  const { onOutcome, onSettled, onBroadcast } = listeners

  try {
    const { confirm, signal, timeout } = options
    const run = { ...(await createRun(context, msgs, options)), isSession }
    const { txHash, onIncluded } = await submitAndNotify(
      () => submit(run, context),
      onBroadcast,
    )
    const handle = trackInclusion(context, run, {
      txHash,
      onSettled: () => {
        notify(onIncluded)
        notify(onSettled)
      },
    })

    if (confirm === ConfirmMode.broadcast) {
      notify(onOutcome, 'accepted')

      return handle
    }

    const receipt = await confirmInclusion(handle, { signal, timeout })

    notify(onOutcome, 'accepted')

    return receipt
  } catch (error) {
    notify(onOutcome, 'failed', error)

    throw error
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
export function executeTransaction(
  ...request: TxRequest<ExecuteTxOptions>
): Promise<TxReceipt | BroadcastHandle> {
  return executeRouted(request, submitMsgs)
}
