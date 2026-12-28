import * as v from 'valibot'
import { PortfolioUpdateType } from './types.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createInput } from '../trading/callIndexer.js'
import { assertOwnSubaccount } from '../trading/parties.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { STREAM_ACCOUNT_PORTFOLIO } from './portfolio-service.js'
import { toPortfolioUpdate, UPDATE_TYPE_NAMES } from './normalize.js'
import { createGrpcStreamSubscription } from '../../transport/index.js'
import { createAddressSchema, assertSubscribeOptions } from '../schemas.js'
import {
  StreamError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { PortfolioUpdate } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribePortfolioRequest = {
  /** An `inj1` or `0x` address. */
  readonly address: string
  /** Leaves out the other subaccounts and the bank balance. */
  readonly subaccountId?: string
  /** Every type when omitted. */
  readonly type?: PortfolioUpdateType
}

const createRequestSchema = () =>
  v.object({
    address: createAddressSchema(),
    subaccountId: v.optional(createSubaccountIdSchema()),
    type: v.optional(v.picklist(Object.values(PortfolioUpdateType))),
  })

export type SubscribePortfolioError =
  | StreamError
  | ValidationError
  | UnexpectedResponseError

export const SubscribePortfolioError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  ValidationError,
  UnexpectedResponseError,
)

/**
 * Subscribes to the balances of an account and of its subaccounts. Each item is
 * the new value of one of them.
 *
 * @example
 * ```ts
 * const updates = subscribePortfolio(client, { address: 'inj1...' })
 *
 * for await (const { type, denom, amount } of updates) {
 *   console.log(type, denom, amount)
 * }
 * ```
 *
 * @throws {@link SubscribePortfolioError}
 */
export const subscribePortfolio = (
  context: TransportContext,
  request: SubscribePortfolioRequest,
  options?: SubscribeOptions,
): Subscription<PortfolioUpdate> => {
  assertSubscribeOptions(options)

  const { type, address, subaccountId } = parseUserInput(
    createRequestSchema(),
    request,
  )

  if (subaccountId !== undefined) {
    assertOwnSubaccount(address, subaccountId)
  }

  return createGrpcStreamSubscription({
    options,
    map: toPortfolioUpdate,
    descriptor: STREAM_ACCOUNT_PORTFOLIO,
    transport: context[CLIENT_INTERNAL].transports.indexer,
    input: createInput(STREAM_ACCOUNT_PORTFOLIO, {
      accountAddress: address,
      ...(subaccountId && { subaccountId }),
      ...(type && { type: UPDATE_TYPE_NAMES[type] }),
    }),
  })
}
