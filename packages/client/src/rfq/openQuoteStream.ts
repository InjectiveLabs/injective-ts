import * as v from 'valibot'
import { resolveOrder } from './order.js'
import { createUuid } from './randomId.js'
import { createQueue } from './quoteQueue.js'
import { RfqRefusedError } from './errors.js'
import { withDeadline } from '../tx/async.js'
import { resolveContract } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { findStreamSigner } from './takerSigner.js'
import { validateInput } from '../extension/index.js'
import { toQuote, toIndicativeQuote } from './quotes.js'
import { createPositiveNumberSchema } from '../tx/index.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { normalizeDecimalString } from '../encoding/decimal.js'
import {
  createDeferred,
  openTakerStream,
  DEFAULT_STREAM_TIMEOUT_MS,
} from './takerStream.js'
import {
  SignerError,
  StreamError,
  TimeoutError,
  AutosignError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type {
  RFQQuoteType,
  TakerStreamResponse,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import type { Queue } from './quoteQueue.js'
import type { RfqConfigOptions } from './config.js'
import type { RfqOrder, ResolvedRfqOrder } from './order.js'
import type { RfqQuote, RfqIndicativeQuote } from './quotes.js'
import type { Subscription, SigningClientContext } from '../types/index.js'

export type OpenQuoteStreamOptions = RfqConfigOptions & {
  /** Closes the stream when aborted, also after it was opened. */
  readonly signal?: AbortSignal
  /** For the connection and each answer, in milliseconds. Defaults to 10000. */
  readonly timeout?: number
  /**
   * Proves to the server whose stream it is. The session of `autosign` does so
   * without asking, once it was authorized to with the feature `streamAuth` of
   * `prepareSetup`. With `true`, the primary wallet does when the session can't,
   * and it is an error when the server doesn't accept it.
   */
  readonly authenticate?: boolean
}

export type RequestQuotesOptions = {
  /** Stops waiting for the server to take the request. */
  readonly signal?: AbortSignal
  /** In milliseconds. Defaults to that of the stream. */
  readonly timeout?: number
}

export type IndicativeRfqOrder = RfqOrder & { readonly indicative: true }

export type RequestedQuotes = {
  readonly rfqId: bigint
  /** Stays open until it is closed, so stop once there are enough. */
  readonly quotes: Subscription<RfqQuote>
}

export type RequestedIndicativeQuotes = {
  readonly quotes: Subscription<RfqIndicativeQuote>
}

export type QuoteStream = {
  /** Whether the server knows that the stream belongs to the account. */
  readonly isAuthenticated: boolean
  /** Whether it can still request quotes. It never connects again. */
  isOpen(): boolean
  /** Safe to repeat. Ends every open request without an error. */
  close(): Promise<void>
  /**
   * Asks the market makers for quotes. Resolves once the server took the
   * request, before the first quote. Quotes for anything else than the order are
   * left out.
   *
   * @example
   * ```ts
   * const { rfqId, quotes } = await stream.requestQuotes(order)
   *
   * for await (const quote of quotes) {
   *   console.log(quote.price, quote.quantity)
   * }
   * ```
   *
   * @throws `RequestQuotesError`. When the connection is lost afterwards,
   * reading the quotes throws a `StreamError`.
   */
  requestQuotes(
    order: RfqOrder & { readonly indicative?: false },
    options?: RequestQuotesOptions,
  ): Promise<RequestedQuotes>
  /**
   * Asks for prices to show, which can't be accepted. The server doesn't say
   * which request they are for, so only those for its whole quantity count.
   */
  requestQuotes(
    order: IndicativeRfqOrder,
    options?: RequestQuotesOptions,
  ): Promise<RequestedIndicativeQuotes>
}

export type OpenQuoteStreamError =
  | SignerError
  | StreamError
  | TimeoutError
  | AutosignError
  | ValidationError
  | RfqRefusedError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | AutosignNotReadyError
  | UnexpectedResponseError

export const OpenQuoteStreamError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  StreamError,
  TimeoutError,
  AutosignError,
  ValidationError,
  RfqRefusedError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  UnexpectedResponseError,
)

export type RequestQuotesError =
  | StreamError
  | TimeoutError
  | ValidationError
  | RfqRefusedError
  | GrpcTransportError

export const RequestQuotesError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  TimeoutError,
  ValidationError,
  RfqRefusedError,
  GrpcTransportError,
)

type QuoteRequest = {
  readonly clientId: string
  readonly order: ResolvedRfqOrder
  readonly isIndicative: boolean
  readonly queue: Queue<RfqQuote | RfqIndicativeQuote>
  readonly accepted: ReturnType<typeof createDeferred<bigint>>
  rfqId?: bigint
}

const createOptionsSchema = () =>
  v.object({
    authenticate: v.optional(v.boolean()),
    timeout: v.optional(createPositiveNumberSchema()),
  })

/**
 * Quotes that arrive before the server says which request they are for. Only
 * kept while such an answer is due.
 */
const MAX_EARLY_QUOTES = 256

const createRequests = (taker: string, contract: string) => {
  const requests = new Map<string, QuoteRequest>()
  let earlyQuotes: RFQQuoteType[] = []

  const all = () => [...requests.values()]
  const isWaiting = ({ rfqId }: QuoteRequest) => rfqId === undefined

  const remove = (clientId: string) => {
    requests.delete(clientId)

    if (!all().some(isWaiting)) {
      earlyQuotes = []
    }
  }

  const isFor = (quote: RFQQuoteType, { order }: QuoteRequest): boolean =>
    quote.marketId === order.marketId &&
    quote.takerDirection.toLowerCase() === order.direction &&
    (!quote.taker || quote.taker === taker) &&
    (!quote.contractAddress || quote.contractAddress === contract)

  /**
   * What is left to go by when the server gave the request no id. Requests with
   * the same terms can share a price, one with another quantity can't.
   */
  const isPriceFor = (quote: RFQQuoteType, request: QuoteRequest): boolean =>
    request.isIndicative &&
    isFor(quote, request) &&
    quote.quantity !== '' &&
    normalizeDecimalString(quote.quantity) === request.order.quantity

  const deliver = (quote: RFQQuoteType, request: QuoteRequest) => {
    const { queue, order, isIndicative } = request
    const item = isIndicative
      ? toIndicativeQuote({ ...quote, taker }, order.direction)
      : toQuote(quote, order.direction)

    if (item) {
      queue.push(item)
    }
  }

  const onQuote = (quote: RFQQuoteType) => {
    const { rfqId, clientId } = quote

    if (rfqId === 0n) {
      // A known price is the whole answer: no acknowledgement, no other quotes.
      const request = all().find(
        (candidate) =>
          isWaiting(candidate) &&
          (!clientId || candidate.clientId === clientId) &&
          isPriceFor(quote, candidate),
      )

      if (request) {
        deliver(quote, request)
        request.queue.end()
        request.accepted.resolve(0n)
        remove(request.clientId)
      }

      return
    }

    const named = clientId
      ? requests.get(clientId)
      : all().find((request) => request.rfqId === rfqId)

    if (named || clientId) {
      if (named && isFor(quote, named)) {
        deliver(quote, named)
      }

      return
    }

    all()
      .filter((request) => request.rfqId === 0n && isPriceFor(quote, request))
      .forEach((request) => deliver(quote, request))

    if (all().some(isWaiting)) {
      earlyQuotes = [...earlyQuotes, quote].slice(-MAX_EARLY_QUOTES)
    }
  }

  const accept = (request: QuoteRequest, rfqId: bigint) => {
    request.rfqId = rfqId
    request.accepted.resolve(rfqId)
    earlyQuotes
      .filter((quote) =>
        rfqId === 0n
          ? isPriceFor(quote, request)
          : quote.rfqId === rfqId && isFor(quote, request),
      )
      .forEach((quote) => deliver(quote, request))

    if (!all().some(isWaiting)) {
      earlyQuotes = []
    }
  }

  return {
    remove,
    add: (request: QuoteRequest) => requests.set(request.clientId, request),
    endAll: (error?: StreamError) => {
      for (const { queue, accepted } of all()) {
        accepted.reject(error ?? new StreamError('The stream was closed'))
        queue.end(error)
      }

      requests.clear()
      earlyQuotes = []
    },
    onMessage: ({ messageType, ...message }: TakerStreamResponse) => {
      if (messageType === 'quote' && message.quote) {
        onQuote(message.quote)
      } else if (messageType === 'request_ack' && message.requestAck) {
        const { rfqId, clientId } = message.requestAck
        const request = requests.get(clientId)

        if (request && isWaiting(request)) {
          accept(request, rfqId)
        }
      } else if (messageType === 'error' && message.error?.id) {
        const { id, code, message: reason } = message.error
        const error = new RfqRefusedError(reason || 'The request was refused', {
          code,
        })

        requests.get(id)?.accepted.reject(error)
        requests.get(id)?.queue.end(error)
        remove(id)
      }
    },
  }
}

/**
 * Opens a stream to request quotes on. It can be opened before there is an
 * order, and serves any number of requests.
 *
 * It never connects again: quotes of a lost connection are gone, so open another
 * one. How long to wait for quotes and which ones to take is up to the app.
 *
 * @example
 * ```ts
 * const stream = await openQuoteStream(client)
 * const { rfqId, quotes } = await stream.requestQuotes(order)
 * ```
 *
 * @throws {@link OpenQuoteStreamError}
 */
export const openQuoteStream = async (
  context: SigningClientContext,
  options: OpenQuoteStreamOptions = {},
): Promise<QuoteStream> => {
  validateInput(createOptionsSchema(), options)

  const {
    signal,
    config,
    authenticate,
    timeout: streamTimeout = DEFAULT_STREAM_TIMEOUT_MS,
  } = options
  const { network } = context[CLIENT_INTERNAL]
  const contract = resolveContract(network, 'rfq', options)
  const taker = await resolveSignerAddress(context, 'signer', signal)
  const signer = await findStreamSigner(context, taker, options)
  const requests = createRequests(taker, contract)
  let isOpen = true

  const stream = await openTakerStream(context, {
    taker,
    signer,
    signal,
    config,
    timeout: streamTimeout,
    mustAuthenticate: authenticate,
    onMessage: requests.onMessage,
    onClose: (error) => {
      isOpen = false
      requests.endAll(error)
    },
  })

  const requestQuotes = async (
    { indicative, ...order }: RfqOrder & { readonly indicative?: boolean },
    { signal: ackSignal, timeout = streamTimeout }: RequestQuotesOptions = {},
  ): Promise<any> => {
    const resolved = resolveOrder(order as RfqOrder)

    validateInput(createOptionsSchema(), { timeout })

    if (!isOpen) {
      throw new StreamError('The stream is closed. Open another one')
    }

    const isIndicative = indicative === true
    const clientId = createUuid()
    const accepted = createDeferred<bigint>()
    const queue = createQueue<RfqQuote | RfqIndicativeQuote>(() =>
      requests.remove(clientId),
    )

    requests.add({ queue, clientId, accepted, isIndicative, order: resolved })
    stream.send({
      messageType: 'request',
      request: {
        clientId,
        memo: '',
        expiry: 0n,
        margin: resolved.margin,
        priceCheck: isIndicative,
        marketId: resolved.marketId,
        quantity: resolved.quantity,
        direction: resolved.direction,
        worstPrice: resolved.worstPrice,
      },
    })

    try {
      const rfqId = await withDeadline(accepted.promise, {
        timeout,
        signal: ackSignal,
      })

      return isIndicative
        ? { quotes: queue.subscription }
        : { rfqId, quotes: queue.subscription }
    } catch (error) {
      requests.remove(clientId)

      throw error
    }
  }

  return {
    requestQuotes,
    isOpen: () => isOpen,
    isAuthenticated: stream.isAuthenticated,
    close: async () => stream.close(),
  }
}
