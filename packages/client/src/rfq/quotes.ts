import { base64 } from '@scure/base'
import { hexToBytes } from '../encoding/hex.js'
import type { RFQQuoteType } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import type { RfqDirection } from './order.js'

/** Until when a quote can be used. */
export type RfqQuoteExpiry =
  | { readonly type: 'time'; readonly time: Date }
  | { readonly type: 'height'; readonly height: bigint }

type RfqQuoteTerms = {
  readonly marketId: string
  /** The one of the order, not the one of the market maker. */
  readonly direction: RfqDirection
  readonly maker: string
  readonly taker: string
  readonly price: string
  readonly quantity: string
  readonly margin: string
  /** Fills less than this are skipped. */
  readonly minFillQuantity?: string
}

/** An offer that `prepareAcceptQuotes` can take. */
export type RfqQuote = RfqQuoteTerms & {
  readonly isIndicative: false
  readonly rfqId: bigint
  readonly expiry: RfqQuoteExpiry
  /** Of the market maker, as hex. */
  readonly signature: string
  readonly signMode?: string
  readonly evmChainId?: number
}

/** A price to show. It can't be accepted. */
export type RfqIndicativeQuote = RfqQuoteTerms & {
  readonly isIndicative: true
}

const toExpiry = ({ expiry }: RFQQuoteType): RfqQuoteExpiry | undefined => {
  if (expiry?.timestamp) {
    return { type: 'time', time: new Date(Number(expiry.timestamp)) }
  }

  return expiry?.height ? { type: 'height', height: expiry.height } : undefined
}

const toTerms = (quote: RFQQuoteType, direction: RfqDirection) => ({
  direction,
  maker: quote.maker,
  taker: quote.taker,
  price: quote.price,
  margin: quote.margin,
  marketId: quote.marketId,
  quantity: quote.quantity,
  ...(quote.minFillQuantity && { minFillQuantity: quote.minFillQuantity }),
})

export const toIndicativeQuote = (
  quote: RFQQuoteType,
  direction: RfqDirection,
): RfqIndicativeQuote => ({ ...toTerms(quote, direction), isIndicative: true })

export const toQuote = (
  quote: RFQQuoteType,
  direction: RfqDirection,
): RfqQuote | undefined => {
  const expiry = toExpiry(quote)
  const { rfqId, signMode, signature, evmChainId } = quote

  if (!expiry || !signature) {
    return undefined
  }

  return {
    ...toTerms(quote, direction),
    rfqId,
    expiry,
    signature,
    isIndicative: false,
    ...(signMode && { signMode }),
    ...(evmChainId && { evmChainId: Number(evmChainId) }),
  }
}

/** As the contract takes it. It has no other fields, and refuses others. */
export const encodeQuote = ({
  maker,
  price,
  expiry,
  margin,
  quantity,
  signMode,
  signature,
  evmChainId,
  minFillQuantity,
}: RfqQuote) => ({
  maker,
  margin,
  price,
  quantity,
  expiry:
    expiry.type === 'time'
      ? { ts: expiry.time.getTime() }
      : { h: Number(expiry.height) },
  signature: base64.encode(hexToBytes(signature)),
  ...(minFillQuantity !== undefined && { min_fill_quantity: minFillQuantity }),
  ...(signMode !== undefined && { sign_mode: signMode }),
  ...(evmChainId !== undefined && { evm_chain_id: evmChainId }),
})
