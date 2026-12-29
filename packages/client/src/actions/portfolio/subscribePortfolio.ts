import * as v from 'valibot'
import { StreamAccountPortfolioRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb'
import { InjectivePortfolioRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb.client'
import { PortfolioUpdateType } from './types.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { assertSubscribeOptions } from '../schemas.js'
import { assertOwnSubaccount } from '../trading/parties.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { toPortfolioUpdate, UPDATE_TYPE_NAMES } from './normalize.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { createGrpcStreamSubscription } from '../../transport/index.js'
import {
  StreamError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { PortfolioUpdate } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribePortfolioRequest =
  | {
      /** An `inj1` or `0x` address. */
      readonly address: string
      /** Omit to subscribe to the bank balance only, never a subaccount. */
      readonly subaccountId?: undefined
      /** Only `'bank'` is allowed without a `subaccountId`. */
      readonly type?: 'bank'
    }
  | {
      /** An `inj1` or `0x` address. */
      readonly address: string
      /** Subscribes to this subaccount only, without the bank balance. */
      readonly subaccountId: string
      /** Both balances of the subaccount when omitted. */
      readonly type?: 'totalBalance' | 'availableBalance'
    }

const createRequestSchema = () =>
  v.pipe(
    v.object({
      address: createAddressSchema(),
      subaccountId: v.optional(createSubaccountIdSchema()),
      type: v.optional(v.picklist(Object.values(PortfolioUpdateType))),
    }),
    v.forward(
      v.check(
        ({ type, subaccountId }) =>
          type === undefined ||
          type === PortfolioUpdateType.bank ||
          subaccountId !== undefined,
        'Expected a subaccount id for the balances of a subaccount',
      ),
      ['subaccountId'],
    ),
    v.forward(
      v.check(
        ({ type, subaccountId }) =>
          type !== PortfolioUpdateType.bank || subaccountId === undefined,
        'Expected no subaccount id for the bank balance',
      ),
      ['subaccountId'],
    ),
  )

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
 * Subscribes to the bank balance of an account or, with a `subaccountId`, to the
 * balances of that subaccount only. Without one, it never yields the balance of
 * a subaccount. Each item is the new value of one balance.
 *
 * It yields live changes only: neither the current balances at the start nor
 * what changed while it was reconnecting. Call `fetchPortfolio` to load the
 * initial state and to resync on reconnect (`options.onReconnect` runs right
 * before the new connection opens, so changes around the handshake can still be
 * missed).
 *
 * @example
 * ```ts
 * const updates = subscribePortfolio(client, {
 *   address: 'inj1...',
 *   subaccountId: '0x...',
 * })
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

  const { type, address, subaccountId } = validateInput(
    createRequestSchema(),
    request,
  )

  if (subaccountId !== undefined) {
    assertOwnSubaccount(address, subaccountId)
  }

  const client = new InjectivePortfolioRPCClient(
    context[CLIENT_INTERNAL].transports.indexer,
  )
  const message = StreamAccountPortfolioRequest.create({
    accountAddress: address,
    ...(subaccountId && { subaccountId }),
    ...(type && { type: UPDATE_TYPE_NAMES[type] }),
  })

  return createGrpcStreamSubscription({
    options,
    map: toPortfolioUpdate,
    openStream: (rpcOptions) =>
      client.streamAccountPortfolio(message, rpcOptions),
  })
}
