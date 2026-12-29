import { encodeQuote } from './quotes.js'
import type { RfqQuote } from './quotes.js'
import type { ResolvedRfqOrder } from './order.js'

export type AcceptQuoteParams = {
  readonly order: ResolvedRfqOrder
  readonly rfqId: bigint
  readonly quotes: readonly RfqQuote[]
}

/** The `accept_quote` of the contract, which refuses fields it doesn't know. */
export const encodeAcceptQuote = ({
  rfqId,
  quotes,
  order: { cid, unfilledAction, ...order },
}: AcceptQuoteParams) => ({
  accept_quote: {
    rfq_id: Number(rfqId),
    market_id: order.marketId,
    direction: order.direction,
    margin: order.margin,
    quantity: order.quantity,
    worst_price: order.worstPrice,
    quotes: quotes.map(encodeQuote),
    subaccount_nonce: order.subaccountNonce,
    ...(unfilledAction && {
      unfilled_action:
        unfilledAction.type === 'limit'
          ? { limit: { price: unfilledAction.price } }
          : { market: {} },
    }),
    ...(cid !== undefined && { cid }),
  },
})
