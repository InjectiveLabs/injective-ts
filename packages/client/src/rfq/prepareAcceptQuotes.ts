import * as v from 'valibot'
import { resolveOrder } from './order.js'
import { invalid } from '../errors/index.js'
import { resolveContract } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { encodeAcceptQuote } from './acceptQuote.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import { prepareExecute, PrepareExecuteError } from '../actions/wasm/index.js'
import type { RfqQuote } from './quotes.js'
import type { RfqConfigOptions } from './config.js'
import type { RfqOrder, ResolvedRfqOrder } from './order.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../types/index.js'

export type PrepareAcceptQuotesRequest = {
  /** The one that the quotes were requested for. */
  readonly order: RfqOrder
  readonly rfqId: bigint
  /** The contract fills them in this order. */
  readonly quotes: readonly RfqQuote[]
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly taker?: string
}

const createRequestSchema = () =>
  v.object({
    taker: v.optional(createAddressSchema()),
    rfqId: v.pipe(v.bigint(), v.gtValue(0n)),
    quotes: v.pipe(
      v.array(
        v.custom<RfqQuote>(
          (quote) =>
            typeof quote === 'object' &&
            quote !== null &&
            'isIndicative' in quote &&
            quote.isIndicative === false,
          'Expected a quote that is not indicative',
        ),
      ),
      v.nonEmpty('Expected at least one quote'),
    ),
  })

const isQuoteFor = (
  quote: RfqQuote,
  rfqId: bigint,
  taker: string,
  { marketId, direction }: ResolvedRfqOrder,
): boolean =>
  quote.rfqId === rfqId &&
  quote.taker === taker &&
  quote.marketId === marketId &&
  quote.direction === direction

export type PrepareAcceptQuotesError = PrepareExecuteError

export const PrepareAcceptQuotesError = PrepareExecuteError

/**
 * Builds the message that trades against the quotes without sending it. It keeps
 * their order, in which the contract fills them, and doesn't check whether they
 * expired: the contract skips those that it can't fill.
 *
 * The transaction can succeed with a partial fill, or without any. Read what
 * happened with `parseRfqFills`.
 *
 * @example
 * ```ts
 * const msg = await prepareAcceptQuotes(client, { order, rfqId, quotes })
 * const receipt = await send(client, msg, { timeoutBlocks: 30 })
 * const [execution] = parseRfqFills(receipt)
 * ```
 *
 * @throws {@link PrepareAcceptQuotesError}
 */
export const prepareAcceptQuotes = async (
  context: PrepareContext,
  request: PrepareAcceptQuotesRequest,
  options?: RequestOptions & RfqConfigOptions,
): Promise<EncodedMsg> => {
  const { rfqId, quotes, ...parties } = validateInput(
    createRequestSchema(),
    request,
  )
  const order = resolveOrder(request.order)
  const contract = resolveContract(
    context[CLIENT_INTERNAL].network,
    'rfq',
    options,
  )
  const taker =
    parties.taker ??
    (await resolveSignerAddress(context, 'taker', options?.signal))
  const foreign = quotes.findIndex(
    (quote) => !isQuoteFor(quote, rfqId, taker, order),
  )

  if (foreign !== -1) {
    throw invalid(
      `quotes.${foreign}`,
      'The quote is for another request, market, direction or taker',
    )
  }

  return prepareExecute(
    context,
    {
      contract,
      sender: taker,
      msg: encodeAcceptQuote({ order, rfqId, quotes }),
    },
    options,
  )
}
