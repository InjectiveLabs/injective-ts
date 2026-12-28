import { TickMismatchError } from './orderTicks.js'
import { executeTransaction } from '../../tx/index.js'
import { isTickSizeMismatchError } from '../../encoding/trading.js'
import type { MarketTicks } from './orderTicks.js'
import type { TxContext } from '../../tx/index.js'
import type { MarketCache } from './marketCache.js'
import type {
  TxReceipt,
  EncodedMsg,
  RequestOptions,
  BroadcastHandle,
  ExecuteTxOptions,
  TransportContext,
} from '../../types/index.js'

export type OrderPlan = {
  readonly marketIds: readonly string[]
  readonly build: (ticks: ReadonlyMap<string, MarketTicks>) => EncodedMsg
}

type OrderPlanParams<Options extends RequestOptions> = {
  readonly plan: OrderPlan
  readonly markets: MarketCache<MarketTicks>
  readonly options?: Options
}

const isStaleTickError = (error: unknown): boolean =>
  error instanceof TickMismatchError || isTickSizeMismatchError(error)

const buildOrderMsg = async (
  context: TransportContext,
  { plan, markets, options }: OrderPlanParams<RequestOptions>,
): Promise<EncodedMsg> => {
  const marketIds = [...new Set(plan.marketIds)]

  await markets.preload(context, marketIds, options)

  return plan.build(
    new Map(
      await Promise.all(
        marketIds.map(
          async (marketId) =>
            [marketId, await markets.get(context, marketId, options)] as const,
        ),
      ),
    ),
  )
}

const withMarketRefresh = async <T>(
  context: TransportContext,
  { plan, markets }: OrderPlanParams<RequestOptions>,
  run: () => Promise<T>,
  canRetry = () => true,
): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    if (plan.marketIds.length === 0 || !isStaleTickError(error)) {
      throw error
    }

    markets.invalidate(context, plan.marketIds)

    if (!canRetry()) {
      throw error
    }
  }

  return run()
}

export const prepareOrderPlan = (
  context: TransportContext,
  params: OrderPlanParams<RequestOptions>,
): Promise<EncodedMsg> =>
  withMarketRefresh(context, params, () => buildOrderMsg(context, params))

export const executeOrderPlan = async (
  context: TxContext,
  params: OrderPlanParams<ExecuteTxOptions>,
): Promise<TxReceipt | BroadcastHandle> => {
  const { options } = params
  let hasEnteredSigning = false

  const result = await withMarketRefresh(
    context,
    params,
    async () =>
      executeTransaction(context, [await buildOrderMsg(context, params)], {
        ...options,
        onStatus: (event) => {
          hasEnteredSigning = true

          return options?.onStatus?.(event)
        },
      }),
    () => !hasEnteredSigning,
  )

  return 'waitForInclusion' in result
    ? {
        ...result,
        waitForInclusion: (waitOptions) =>
          withMarketRefresh(
            context,
            params,
            () => result.waitForInclusion(waitOptions),
            () => false,
          ),
      }
    : result
}
