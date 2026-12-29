import * as v from 'valibot'
import { spotMarkets } from './marketCache.js'
import { needsLookup } from '../trading/orderTicks.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { resolveSender, resolveSubaccountId } from '../trading/parties.js'
import { encodeBatchUpdateOrders } from '../../encoding/exchange-messages.js'
import {
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import {
  hasOrderId,
  MISSING_ORDER_ID,
  createCancelEntries,
} from './cancellations.js'
import {
  planSpotOrder,
  createLimitOrderSchema,
  createMarketOrderSchema,
} from './orders.js'
import {
  SignerError,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotOrderToCancel } from './cancellations.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'
import type {
  SpotOrderInput,
  SpotLimitOrderRequest,
  SpotMarketOrderRequest,
} from './orders.js'

export type BatchUpdateSpotOrdersRequest = {
  /**
   * The subaccount of `cancelAllMarketIds`, and of every order without one of
   * its own. Defaults to subaccount `0`.
   */
  readonly subaccountId?: string
  /** Cancels every order that the subaccount has in these markets. */
  readonly cancelAllMarketIds?: readonly string[]
  /** Can't be in a market of `cancelAllMarketIds`. */
  readonly cancelOrders?: readonly SpotOrderToCancel[]
  readonly createLimitOrders?: readonly SpotLimitOrderRequest[]
  readonly createMarketOrders?: readonly SpotMarketOrderRequest[]
}

export type PrepareBatchUpdateSpotOrdersRequest =
  BatchUpdateSpotOrdersRequest & {
    /** An `inj1` or `0x` address. Defaults to the signer's. */
    readonly sender?: string
  }

const createCancelOrderSchema = () =>
  v.pipe(
    v.object(createCancelEntries()),
    v.forward(
      v.check((order) => hasOrderId(order), MISSING_ORDER_ID),
      ['orderHash'],
    ),
  )

const createRequestSchema = () =>
  v.pipe(
    v.object({
      sender: v.optional(createAddressSchema()),
      subaccountId: v.optional(createSubaccountIdSchema()),
      cancelAllMarketIds: v.optional(v.array(createMarketIdSchema()), []),
      cancelOrders: v.optional(v.array(createCancelOrderSchema()), []),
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
        cancelOrders.length > 0 ||
        createLimitOrders.length > 0 ||
        cancelAllMarketIds.length > 0 ||
        createMarketOrders.length > 0,
      'Expected at least one order to cancel or to create',
    ),
    v.rawCheck(({ dataset, addIssue }) => {
      if (!dataset.typed) {
        return
      }

      const { value } = dataset
      const { cancelOrders, cancelAllMarketIds } = value

      cancelOrders.forEach((order, index) => {
        if (cancelAllMarketIds.includes(order.marketId)) {
          addIssue({
            message:
              'Every order of the market is canceled by `cancelAllMarketIds`',
            path: [
              {
                type: 'object',
                origin: 'value',
                input: value,
                key: 'cancelOrders',
                value: cancelOrders,
              },
              {
                type: 'array',
                origin: 'value',
                input: cancelOrders,
                key: index,
                value: order,
              },
            ],
          })
        }
      })
    }),
  )

export type PrepareBatchUpdateSpotOrdersError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const PrepareBatchUpdateSpotOrdersError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

export const planBatchUpdateOrders = async (
  context: PrepareContext,
  request: PrepareBatchUpdateSpotOrdersRequest,
  options?: RequestOptions,
): Promise<OrderPlan> => {
  const input = validateInput(createRequestSchema(), request)
  const sender = await resolveSender(context, input.sender, options)
  const subaccountId = resolveSubaccountId(sender, input.subaccountId)
  const cancelOrders = input.cancelOrders.map((order, index) => ({
    ...order,
    subaccountId: resolveSubaccountId(
      sender,
      order.subaccountId ?? subaccountId,
      `cancelOrders.${index}.subaccountId`,
    ),
  }))

  const planOrders = (
    orders: readonly SpotOrderInput[],
    name: 'createLimitOrders' | 'createMarketOrders',
  ) =>
    orders.map((order, index) =>
      planSpotOrder({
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
        spotOrdersToCancel: cancelOrders,
        spotOrdersToCreate: limitOrders.map((encode) => encode(ticks)),
        spotMarketOrdersToCreate: marketOrders.map((encode) => encode(ticks)),
        spotMarketIdsToCancelAll: [...new Set(input.cancelAllMarketIds)],
      }),
  }
}

/**
 * Builds the message that cancels and places several spot orders without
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
 *     { marketId: '0x...', orderType: 'buy', price: '25', quantity: '1' },
 *     { marketId: '0x...', orderType: 'sell', price: '26', quantity: '1' },
 *   ],
 * })
 * ```
 *
 * @throws {@link PrepareBatchUpdateSpotOrdersError}
 */
export const prepareBatchUpdateOrders = async (
  context: PrepareContext,
  request: PrepareBatchUpdateSpotOrdersRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: spotMarkets,
    plan: await planBatchUpdateOrders(context, request, options),
  })
