import * as v from 'valibot'
import { StreamPositionsV2Request } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { derivativeMarkets } from './marketCache.js'
import { toDerivativePosition } from './normalize.js'
import { validateInput } from '../../errors/index.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { assertSubscribeOptions } from '../schemas.js'
import { DerivativesStreamError } from './subscriptionErrors.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { isIncluded, subscribeItems } from '../trading/subscribeItems.js'
import {
  createIdListSchema,
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import type { DerivativePosition } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribePositionsRequest = {
  /** In any of these markets. In every market when omitted. */
  readonly marketIds?: readonly string[]
  readonly subaccountId?: string
  /** An `inj1` or `0x` address. */
  readonly accountAddress?: string
}

const CLOSED = 'delete'

const createRequestSchema = () =>
  v.object({
    marketIds: v.optional(createIdListSchema(createMarketIdSchema())),
    accountAddress: v.optional(createAddressSchema()),
    subaccountId: v.optional(createSubaccountIdSchema()),
  })

export type SubscribePositionsError = DerivativesStreamError

export const SubscribePositionsError = DerivativesStreamError

/**
 * Subscribes to positions. A position is an item each time it changes, and has
 * the quantity `'0'` once it is closed. Leaves out positions in unsupported
 * market types, such as binary options.
 *
 * @example
 * ```ts
 * const positions = subscribePositions(client, { accountAddress: 'inj1...' })
 *
 * for await (const { ticker, quantity } of positions) {
 *   console.log(ticker, quantity)
 * }
 * ```
 *
 * @throws {@link SubscribePositionsError}
 */
export const subscribePositions = (
  context: TransportContext,
  request: SubscribePositionsRequest = {},
  options?: SubscribeOptions,
): Subscription<DerivativePosition> => {
  assertSubscribeOptions(options)

  const input = validateInput(createRequestSchema(), request)
  const { marketIds, subaccountId } = input
  const client = new InjectiveDerivativeExchangeRPCClient(
    context[CLIENT_INTERNAL].transports.indexer,
  )
  const message = StreamPositionsV2Request.create(input)

  return subscribeItems(
    context,
    {
      openStream: (rpcOptions) => client.streamPositionsV2(message, rpcOptions),
      markets: derivativeMarkets,
      normalize: toDerivativePosition,
      select: ({ position, operationType }) => {
        if (
          !position ||
          !isIncluded(marketIds, position.marketId) ||
          !isIncluded(subaccountId && [subaccountId], position.subaccountId)
        ) {
          return undefined
        }

        return operationType === CLOSED
          ? { ...position, quantity: '0' }
          : position
      },
    },
    options,
  )
}
