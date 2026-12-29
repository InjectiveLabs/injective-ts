import * as v from 'valibot'
import { RfqDirection } from './order.js'
import { isRfqContract } from './config.js'
import { decodeResponse } from '../errors/index.js'
import { parseUnits, formatUnits } from '../encoding/decimal.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import type { TxEvent, TxReceipt } from '../types/index.js'

export type RfqFill = {
  readonly maker: string
  readonly price: string
  readonly quantity: string
  /** What the taker paid as margin for it. */
  readonly margin: string
}

export type SkippedRfqQuote = {
  readonly maker: string
  readonly reason: string
}

/** What the contract did with one accepted request. */
export type RfqExecution = {
  readonly txHash: string
  readonly rfqId: bigint
  readonly marketId: string
  readonly taker: string
  readonly direction: RfqDirection
  /** What was asked for. */
  readonly quantity: string
  readonly fills: readonly RfqFill[]
  /** Quotes that the contract could not fill. */
  readonly skipped: readonly SkippedRfqQuote[]
  /** May be less than `quantity`, and `0`. */
  readonly filledQuantity: string
  /** Absent when nothing was filled. */
  readonly averagePrice?: string
  /** What no quote filled, whatever became of it. */
  readonly unfilledQuantity: string
  /**
   * What the contract passed on to the orderbook for the `unfilledAction`, which
   * doesn't prove that an order was placed.
   */
  readonly fallbackQuantity: string
  readonly cid?: string
  /** Of the signed request, as `0x` and hex, when it was one. */
  readonly requestId?: string
}

export type ParseRfqFillsOptions = {
  /** Another RFQ contract than the ones that the package knows. */
  readonly contract?: string
}

const DECIMALS = 18
const EVENT_TYPE = 'wasm-rfq-accept-quote'

const createDecimalSchema = () => v.pipe(v.string(), v.decimal())

const createJsonSchema = <Schema extends v.GenericSchema>(schema: Schema) =>
  v.pipe(v.string(), v.parseJson(), schema)

const createEventSchema = () =>
  v.object({
    taker: v.string(),
    market_id: v.string(),
    request_id: v.optional(v.string()),
    rfq_id: v.pipe(v.string(), v.digits(), v.toBigint()),
    direction: v.pipe(
      v.string(),
      v.toLowerCase(),
      v.picklist([RfqDirection.long, RfqDirection.short]),
    ),
    quantity: createJsonSchema(createDecimalSchema()),
    cid: v.optional(createJsonSchema(v.nullable(v.string()))),
    fallback_quantity: createJsonSchema(createDecimalSchema()),
    unfilled_action: v.optional(createJsonSchema(v.unknown())),
    fallback_order_quantity: v.optional(
      createJsonSchema(createDecimalSchema()),
    ),
    quotes: createJsonSchema(
      v.array(v.object({ maker: v.string(), price: createDecimalSchema() })),
    ),
    results: createJsonSchema(
      v.array(
        v.object({
          maker: v.string(),
          e: v.optional(v.string()),
          q: v.optional(createDecimalSchema()),
          m: v.optional(createDecimalSchema()),
        }),
      ),
    ),
  })

type AcceptQuoteEvent = v.InferOutput<ReturnType<typeof createEventSchema>>

const toUnits = (value: string): bigint => parseUnits(value, DECIMALS)

/** The results don't tell the price, only the maker, and are in quote order. */
const readResults = ({ quotes, results }: AcceptQuoteEvent) => {
  const remaining = [...quotes]
  const fills: RfqFill[] = []
  const skipped: SkippedRfqQuote[] = []

  for (const { e: reason, m: margin = '0', maker, q: quantity } of results) {
    const index = remaining.findIndex((quote) => quote.maker === maker)
    const [quote] = remaining.splice(index, index === -1 ? 0 : 1)

    if (!quote) {
      throw new Error('The contract reported a fill without a quote')
    }

    if (quantity !== undefined && toUnits(quantity) > 0n) {
      fills.push({ maker, margin, quantity, price: quote.price })
    } else {
      skipped.push({ maker, reason: reason ?? 'Not filled' })
    }
  }

  return { fills, skipped }
}

const toExecution = (txHash: string, event: AcceptQuoteEvent): RfqExecution => {
  const { fills, skipped } = readResults(event)
  const filled = fills.reduce((sum, fill) => sum + toUnits(fill.quantity), 0n)
  const notional = fills.reduce(
    (sum, { price, quantity }) => sum + toUnits(price) * toUnits(quantity),
    0n,
  )
  const hasFallback = (event.unfilled_action ?? null) !== null

  return {
    fills,
    txHash,
    skipped,
    taker: event.taker,
    rfqId: event.rfq_id,
    marketId: event.market_id,
    direction: event.direction,
    quantity: event.quantity,
    filledQuantity: formatUnits(filled, DECIMALS),
    unfilledQuantity: formatUnits(toUnits(event.quantity) - filled, DECIMALS),
    // Without an action, `fallback_quantity` is what was left and dropped.
    fallbackQuantity: hasFallback
      ? (event.fallback_order_quantity ?? event.fallback_quantity)
      : '0',
    ...(filled > 0n && {
      averagePrice: formatUnits(notional / filled, DECIMALS),
    }),
    ...(event.cid != null && { cid: event.cid }),
    ...(event.request_id && { requestId: `0x${event.request_id}` }),
  }
}

const readAttribute = (
  { attributes }: TxEvent,
  name: string,
): string | undefined => attributes.find(({ key }) => key === name)?.value

/**
 * Reads what the RFQ contract did in a transaction: one entry for each request
 * that it settled, and none when there is no such request. A transaction that
 * succeeded can have a partial fill, or none at all.
 *
 * @example
 * ```ts
 * const [execution] = parseRfqFills(receipt)
 *
 * console.log(execution?.filledQuantity, execution?.averagePrice)
 * ```
 *
 * @throws `UnexpectedResponseError` when it can't read the event, and
 * `ValidationError`
 */
export const parseRfqFills = (
  { events, txHash }: Pick<TxReceipt, 'events' | 'txHash'>,
  options: ParseRfqFillsOptions = {},
): readonly RfqExecution[] => {
  const { contract } = validateInput(
    v.object({ contract: v.optional(createAddressSchema()) }),
    options,
  )

  return events
    .filter((event) => {
      const emitter = readAttribute(event, '_contract_address') ?? ''

      return (
        event.type === EVENT_TYPE &&
        (contract ? emitter === contract : isRfqContract(emitter))
      )
    })
    .map(({ attributes }) =>
      decodeResponse(() =>
        toExecution(
          txHash,
          v.parse(
            createEventSchema(),
            Object.fromEntries(
              attributes.map(({ key, value }) => [key, value]),
            ),
          ),
        ),
      ),
    )
}
