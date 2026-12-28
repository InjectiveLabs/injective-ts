import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { derivativeMarkets } from './marketCache.js'
import { needsLookup } from '../trading/orderTicks.js'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOrderError } from './prepareErrors.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { toOrderToCancel, createCancelSchema } from './cancelInput.js'
import { resolveSender, resolveSubaccountId } from '../trading/parties.js'
import { encodeBatchUpdateOrders } from '../../encoding/exchange-messages.js'
import {
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import {
  planOrder,
  createLimitOrderSchema,
  createMarketOrderSchema,
} from './orderInput.js'
import type { PrepareContext } from '../context.js'
import type { CancelOrderInput } from './cancelInput.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'
import type {
  ParsedOrder,
  LimitOrderInput,
  MarketOrderInput,
} from './orderInput.js'

export type BatchUpdateDerivativeOrdersRequest = {
  /**
   * What `cancelAllMarketIds` applies to, and the default of every order in the
   * batch. Defaults to the subaccount `0` of the sender.
   */
  readonly subaccountId?: string
  /** Cancels every order of the subaccount in these markets. */
  readonly cancelAllMarketIds?: readonly string[]
  /** Not in a market of `cancelAllMarketIds`. */
  readonly cancelOrders?: readonly CancelOrderInput[]
  readonly createLimitOrders?: readonly LimitOrderInput[]
  readonly createMarketOrders?: readonly MarketOrderInput[]
}

export type PrepareBatchUpdateDerivativeOrdersRequest =
  BatchUpdateDerivativeOrdersRequest & {
    /** An `inj1` or `0x` address. Defaults to the signer's. */
    readonly sender?: string
  }

const createRequestSchema = () =>
  v.pipe(
    v.object({
      sender: v.optional(createAddressSchema()),
      subaccountId: v.optional(createSubaccountIdSchema()),
      cancelAllMarketIds: v.optional(v.array(createMarketIdSchema()), []),
      cancelOrders: v.optional(v.array(createCancelSchema()), []),
      createLimitOrders: v.optional(v.array(createLimitOrderSchema()), []),
      createMarketOrders: v.optional(v.array(createMarketOrderSchema()), []),
    }),
    v.check(
      ({
        cancelOrders,
        createLimitOrders,
        cancelAllMarketIds,
        createMarketOrders,
      }) =>
        cancelOrders.length +
          createLimitOrders.length +
          cancelAllMarketIds.length +
          createMarketOrders.length >
        0,
      'Expected at least one order to cancel or to create',
    ),
    v.forward(
      v.check(({ cancelOrders, cancelAllMarketIds }) => {
        const marketIds = new Set<string>(cancelAllMarketIds)

        return !cancelOrders.some(({ marketId }) => marketIds.has(marketId))
      }, 'Expected no order of a market in `cancelAllMarketIds`'),
      ['cancelOrders'],
    ),
  )

export type PrepareBatchUpdateDerivativeOrdersError = PrepareOrderError

export const PrepareBatchUpdateDerivativeOrdersError = PrepareOrderError

export const planBatchUpdateOrders = async (
  context: PrepareContext,
  request: PrepareBatchUpdateDerivativeOrdersRequest,
  options?: RequestOptions,
): Promise<OrderPlan> => {
  const input = parseUserInput(createRequestSchema(), request)
  const sender = await resolveSender(context, input.sender, options)
  const subaccountId = resolveSubaccountId(sender, input.subaccountId)
  const derivativeOrdersToCancel = input.cancelOrders.map((order, index) =>
    toOrderToCancel(
      { ...order, subaccountId: order.subaccountId ?? subaccountId },
      sender,
      `cancelOrders.${index}`,
    ),
  )

  const planOrders = (
    orders: readonly ParsedOrder[],
    name: 'createLimitOrders' | 'createMarketOrders',
  ) =>
    orders.map((order, index) =>
      planOrder({
        sender,
        path: `${name}.${index}`,
        order: { ...order, subaccountId: order.subaccountId ?? subaccountId },
      }),
    )

  const { createLimitOrders, createMarketOrders } = input
  const limitOrders = planOrders(createLimitOrders, 'createLimitOrders')
  const marketOrders = planOrders(createMarketOrders, 'createMarketOrders')

  return {
    marketIds: [...createLimitOrders, ...createMarketOrders]
      .filter(needsLookup)
      .map(({ marketId }) => marketId),
    build: (ticks) =>
      encodeBatchUpdateOrders({
        sender,
        subaccountId,
        derivativeOrdersToCancel,
        derivativeMarketIdsToCancelAll: [...new Set(input.cancelAllMarketIds)],
        derivativeOrdersToCreate: limitOrders.map((encode) => encode(ticks)),
        derivativeMarketOrdersToCreate: marketOrders.map((encode) =>
          encode(ticks),
        ),
      }),
  }
}

/**
 * Builds the message that cancels and creates several orders at once without
 * sending it, to batch it with others or to simulate it. Needs no signer when
 * `sender` is given.
 *
 * Prices and quantities are rounded to the tick sizes of their market, unless
 * `strictTick` or `skipRounding` is set on the order. The price of a buy order is
 * rounded down and the one of a sell order up, so it is never worse than asked
 * for. The quantity is rounded down.
 *
 * An order that can't be canceled or placed does not fail the transaction, nor
 * the other orders.
 *
 * @example
 * ```ts
 * const msg = await prepareBatchUpdateOrders(client, {
 *   sender: 'inj1...',
 *   cancelAllMarketIds: ['0x...'],
 *   createLimitOrders: [
 *     {
 *       marketId: '0x...',
 *       orderType: 'buyPostOnly',
 *       price: '25.5',
 *       quantity: '10',
 *       leverage: '5',
 *     },
 *   ],
 * })
 * ```
 *
 * @throws {@link PrepareBatchUpdateDerivativeOrdersError}
 */
export const prepareBatchUpdateOrders = async (
  context: PrepareContext,
  request: PrepareBatchUpdateDerivativeOrdersRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planBatchUpdateOrders(context, request, options),
  })
