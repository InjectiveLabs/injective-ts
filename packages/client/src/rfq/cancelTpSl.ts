import * as v from 'valibot'
import { resolveContract } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { validateInput } from '../extension/index.js'
import { assertTxOptions } from '../actions/schemas.js'
import { createSubaccountNonceSchema } from './order.js'
import { execute, ExecuteError } from '../actions/wasm/index.js'
import { createMarketIdSchema } from '../actions/trading/schemas.js'
import type { RfqConfigOptions } from './config.js'
import type {
  TxReceipt,
  IncludedTxOptions,
  SigningClientContext,
} from '../types/index.js'

export type CancelTpSlRequest = {
  readonly marketId: string
  /** The index of the subaccount. Defaults to `0`. */
  readonly subaccountNonce?: number
}

const createRequestSchema = () =>
  v.object({
    marketId: createMarketIdSchema(),
    subaccountNonce: createSubaccountNonceSchema(),
  })

const executeRfq = (
  context: SigningClientContext,
  msg: object,
  options: IncludedTxOptions & RfqConfigOptions = {},
): Promise<TxReceipt> => {
  const { config, ...txOptions } = options
  const { network } = context[CLIENT_INTERNAL]

  return execute(
    context,
    { msg, contract: resolveContract(network, 'rfq', { config }) },
    txOptions,
  )
}

export type CancelTpSlError = ExecuteError

export const CancelTpSlError = ExecuteError

/**
 * Cancels both the take-profit and the stop-loss of a market. The contract can't
 * cancel one of them: use `setTpSl` with only the other one. Resolves once the
 * transaction is in a block.
 *
 * @example
 * ```ts
 * await cancelTpSl(client, { marketId: '0x...' })
 * ```
 *
 * @throws {@link CancelTpSlError}
 */
export const cancelTpSl = async (
  context: SigningClientContext,
  request: CancelTpSlRequest,
  options?: IncludedTxOptions & RfqConfigOptions,
): Promise<TxReceipt> => {
  const { marketId, subaccountNonce } = validateInput(
    createRequestSchema(),
    request,
  )

  assertTxOptions(options)

  return executeRfq(
    context,
    {
      cancel_intent_lane: {
        market_id: marketId,
        subaccount_nonce: subaccountNonce,
      },
    },
    options,
  )
}

export type CancelAllTpSlError = ExecuteError

export const CancelAllTpSlError = ExecuteError

/**
 * Cancels the take-profits and stop-losses of all markets and subaccounts.
 * Resolves once the transaction is in a block.
 *
 * @example
 * ```ts
 * await cancelAllTpSl(client)
 * ```
 *
 * @throws {@link CancelAllTpSlError}
 */
export const cancelAllTpSl = async (
  context: SigningClientContext,
  options?: IncludedTxOptions & RfqConfigOptions,
): Promise<TxReceipt> => {
  assertTxOptions(options)

  return executeRfq(context, { cancel_all_intents: {} }, options)
}
