import { StreamError } from '../../errors/index.js'
import { retryTransient } from './retryTransient.js'
import { limitDepth, sortOrderbook, applyOrderbookUpdate } from './orderbook.js'
import {
  sleep,
  DEFAULT_MAX_BUFFER_SIZE,
  createAsyncSubscription,
  createGrpcStreamSubscription,
} from '../../transport/index.js'
import type { MarketCache } from './marketCache.js'
import type { OpenGrpcStream } from '../../transport/index.js'
import type { Orderbook, OrderbookUpdate } from './orderbook.js'
import type {
  Subscription,
  RequestOptions,
  SubscribeOptions,
  TransportContext,
} from '../../types/index.js'

export type SyncOrderbookParams<Message, Market, Book extends Orderbook> = {
  readonly marketId: string
  readonly depth?: number
  readonly markets: MarketCache<Market>
  readonly openStream: OpenGrpcStream<{
    readonly orderbookLevelUpdates?: Message
  }>
  readonly toUpdate: (message: Message, market: Market) => OrderbookUpdate
  readonly fetchSnapshot: (
    context: TransportContext,
    request: { readonly marketId: string },
    options?: RequestOptions,
  ) => Promise<Book>
}

type OrderbookEvent = { readonly connectionId: number } & (
  | { readonly kind: 'delta'; readonly delta: OrderbookUpdate }
  | { readonly kind: 'connect' }
  | { readonly kind: 'resync' }
)

type OrderbookEvents = {
  readonly events: Subscription<OrderbookEvent>
  isCurrent(event: OrderbookEvent): boolean
}

const STARTUP_RESYNC_DELAY_MS = 2_000

const createOrderbookEvents = <Message, Market, Book extends Orderbook>(
  { toUpdate, openStream }: SyncOrderbookParams<Message, Market, Book>,
  market: Market,
  options: SubscribeOptions,
): OrderbookEvents => {
  let connectionId = 0

  const events = createAsyncSubscription<OrderbookEvent>(
    async (emit, signal) => {
      const announceConnection = () => {
        const connection = { connectionId }

        emit({ ...connection, kind: 'connect' })
        void sleep(STARTUP_RESYNC_DELAY_MS, signal).then(() =>
          emit({ ...connection, kind: 'resync' }),
        )
      }
      const updates = createGrpcStreamSubscription({
        openStream,
        map: ({ orderbookLevelUpdates: message }): undefined => {
          if (message) {
            emit({
              connectionId,
              kind: 'delta',
              delta: toUpdate(message, market),
            })
          }
        },
        options: {
          ...options,
          signal,
          onReconnect: (attempt) => {
            connectionId++
            announceConnection()

            return options.onReconnect?.(attempt)
          },
        },
      })
      const end = updates[Symbol.asyncIterator]().next()

      announceConnection()
      await end
    },
    { signal: options.signal, maxBufferSize: options.maxBufferSize },
  )

  return {
    events,
    isCurrent: (event) => event.connectionId === connectionId,
  }
}

export const syncOrderbook = <Message, Market, Book extends Orderbook>(
  context: TransportContext,
  params: SyncOrderbookParams<Message, Market, Book>,
  options: SubscribeOptions = {},
): Subscription<Book> =>
  createAsyncSubscription(
    async (emit, signal) => {
      const { depth, markets, marketId, fetchSnapshot } = params
      const { headers, maxReconnectAttempts } = options
      const retryOptions = { signal, maxReconnectAttempts }
      const market = await retryTransient(
        () => markets.get(context, marketId, { signal, headers }),
        retryOptions,
      )
      const { events, isCurrent } = createOrderbookEvents(params, market, {
        ...options,
        signal,
        maxBufferSize: DEFAULT_MAX_BUFFER_SIZE,
      })
      let orderbook: Book | undefined
      let loadedConnectionId: number | undefined
      let isContinuous = false

      const loadOrderbook = (event: OrderbookEvent) =>
        retryTransient(async () => {
          if (!isCurrent(event)) {
            return undefined
          }

          const snapshot = await fetchSnapshot(
            context,
            { marketId },
            { signal, headers },
          )

          if (
            event.kind === 'delta' &&
            snapshot.sequence < event.delta.sequence - 1n
          ) {
            throw new StreamError('The orderbook is behind its updates', {
              code: 'UNAVAILABLE',
            })
          }

          return sortOrderbook(snapshot)
        }, retryOptions)

      for await (const event of events) {
        if (!isCurrent(event)) {
          continue
        }

        if (event.connectionId !== loadedConnectionId) {
          isContinuous = false
          orderbook = undefined
        }

        if (event.kind === 'resync') {
          if (isContinuous) {
            continue
          }

          if (orderbook) {
            const checked = await loadOrderbook(event)

            if (checked && checked.sequence > orderbook.sequence) {
              orderbook = checked
              emit(limitDepth(orderbook, depth))
            }

            continue
          }

          orderbook = await loadOrderbook(event)

          if (orderbook) {
            loadedConnectionId = event.connectionId
            emit(limitDepth(orderbook, depth))
          }

          continue
        }

        if (event.kind === 'connect') {
          orderbook = await loadOrderbook(event)

          if (orderbook) {
            loadedConnectionId = event.connectionId
            emit(limitDepth(orderbook, depth))
          }

          continue
        }

        if (!orderbook || event.delta.sequence > orderbook.sequence + 1n) {
          orderbook = await loadOrderbook(event)

          if (!orderbook) {
            continue
          }

          loadedConnectionId = event.connectionId
          emit(limitDepth(orderbook, depth))
        }

        if (event.delta.sequence === orderbook.sequence + 1n) {
          isContinuous = true
          orderbook = applyOrderbookUpdate(orderbook, event.delta)
          emit(limitDepth(orderbook, depth))
        }
      }
    },
    { ...options, maxBufferSize: options.maxBufferSize ?? 1 },
  )
