import { stackIntercept } from '@protobuf-ts/runtime-rpc'
import { notify } from './notify.js'
import { sleep, backoffDelay, MAX_TIMER_MS } from './timing.js'
import {
  StreamError,
  mapGrpcError,
  decodeResponse,
  InjectiveClientError,
} from '../errors/index.js'
import type { ServiceType, RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { RetryEnvironment } from './grpc.js'
import type { Subscription, SubscribeOptions } from '../types/subscription.js'

declare const STREAM_TYPES: unique symbol

export type StreamTimer = ReturnType<typeof globalThis.setTimeout>

export type StreamEnvironment = RetryEnvironment & {
  setTimeout(callback: () => void, ms: number): StreamTimer
  clearTimeout(timer: StreamTimer | undefined): void
}

export type GrpcStreamDescriptor<I extends object, O extends object> = {
  readonly service: ServiceType
  readonly index: number
  readonly [STREAM_TYPES]?: { readonly input: I; readonly output: O }
}

export type GrpcStreamParams<I extends object, O extends object, T> = {
  readonly transport: RpcTransport
  readonly descriptor: GrpcStreamDescriptor<I, O>
  readonly input: I
  readonly map: (frame: O) => T | undefined
  readonly options?: SubscribeOptions
  readonly environment?: StreamEnvironment
}

export type AsyncSubscriptionOptions = {
  readonly signal?: AbortSignal
  readonly maxBufferSize?: number
}

export type RunSubscription<T> = (
  emit: (item: T) => void,
  signal: AbortSignal,
) => Promise<void>

type PendingRead<T> = {
  resolve(result: IteratorResult<T, undefined>): void
  reject(error: unknown): void
}

type Failure = { readonly error: unknown }

type ConnectionEnd = {
  readonly wasHealthy: boolean
  readonly failure?: Failure
}

export const DEFAULT_MAX_BUFFER_SIZE = 256
const HEALTHY_CONNECTION_MS = 30_000
const RECONNECT_BACKOFF = { baseMs: 250, maxMs: 30_000 } as const

const defaultStreamEnvironment: StreamEnvironment = {
  sleep,
  random: () => Math.random(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer),
}

export const reconnectDelay = (attempt: number, random: number): number =>
  backoffDelay(attempt, random, RECONNECT_BACKOFF)

export const canReconnectAfter = ({
  code,
  status,
}: InjectiveClientError): boolean =>
  code === 'ABORTED' ||
  code === 'INTERNAL' ||
  code === 'CANCELLED' ||
  code === 'DATA_LOSS' ||
  code === 'UNAVAILABLE' ||
  code === 'DEADLINE_EXCEEDED' ||
  code === 'RESOURCE_EXHAUSTED' ||
  (code === 'UNKNOWN' && status !== undefined && status >= 500)

const toStreamError = ({ failure }: ConnectionEnd): StreamError => {
  if (!failure) {
    return new StreamError('The server closed the stream')
  }

  const { code, status, message } = mapGrpcError(failure.error)

  return new StreamError(message, { code, status, cause: failure.error })
}

const readUntilAbort = <T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
): Promise<IteratorResult<T> | undefined> =>
  new Promise((resolve, reject) => {
    const onAbort = () => resolve(undefined)

    if (signal.aborted) {
      onAbort()

      return
    }

    signal.addEventListener('abort', onAbort, { once: true })
    iterator
      .next()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort))
  })

const readConnection = async <I extends object, O extends object, T>(
  {
    map,
    input,
    transport,
    descriptor,
    options: { headers, idleTimeoutMs = 0 } = {},
    environment = defaultStreamEnvironment,
  }: GrpcStreamParams<I, O, T>,
  emit: (item: T) => void,
  signal: AbortSignal,
): Promise<ConnectionEnd> => {
  const connection = new AbortController()
  const disconnect = () => connection.abort()
  let hasAnswered = false
  let hasReceived = false
  let wasOpenLongEnough = false
  let idleTimer: StreamTimer | undefined

  const restartIdleTimer = () => {
    environment.clearTimeout(idleTimer)

    if (idleTimeoutMs > 0) {
      idleTimer = environment.setTimeout(
        disconnect,
        Math.min(idleTimeoutMs, MAX_TIMER_MS),
      )
    }
  }

  const healthyTimer = environment.setTimeout(() => {
    wasOpenLongEnough = true
  }, HEALTHY_CONNECTION_MS)

  signal.addEventListener('abort', disconnect, { once: true })

  try {
    const call = stackIntercept<I, O>(
      'serverStreaming',
      transport,
      descriptor.service.methods[descriptor.index]!,
      transport.mergeOptions({
        abort: connection.signal,
        ...(headers && { meta: headers }),
      }),
      input,
    )
    const frames = call.responses[Symbol.asyncIterator]()

    call.headers.then(
      () => {
        hasAnswered = true
      },
      () => undefined,
    )

    while (true) {
      restartIdleTimer()

      const frame = await readUntilAbort(frames, connection.signal)

      if (!frame) {
        return { wasHealthy: hasAnswered || hasReceived }
      }

      if (frame.done) {
        return { wasHealthy: hasReceived || wasOpenLongEnough }
      }

      hasReceived = true

      const item = decodeResponse(() => map(frame.value))

      if (item !== undefined) {
        emit(item)
      }
    }
  } catch (error) {
    if (error instanceof InjectiveClientError) {
      throw error
    }

    return {
      failure: { error },
      wasHealthy: hasReceived || wasOpenLongEnough,
    }
  } finally {
    environment.clearTimeout(idleTimer)
    environment.clearTimeout(healthyTimer)
    signal.removeEventListener('abort', disconnect)
    // The iterator of `responses` has no `return()`, so only this disconnects.
    disconnect()
  }
}

export const createAsyncSubscription = <T>(
  run: RunSubscription<T>,
  {
    signal,
    maxBufferSize = DEFAULT_MAX_BUFFER_SIZE,
  }: AsyncSubscriptionOptions = {},
): Subscription<T> => {
  const controller = new AbortController()
  const buffer: T[] = []
  const pendingReads: PendingRead<T>[] = []
  let hasStarted = false
  let hasEnded = false
  let unreadFailure: Failure | undefined

  const end = (failure?: Failure) => {
    if (hasEnded) {
      return
    }

    hasEnded = true
    unreadFailure = failure
    signal?.removeEventListener('abort', close)
    controller.abort()

    for (const { resolve, reject } of pendingReads.splice(0)) {
      if (unreadFailure) {
        reject(unreadFailure.error)
        unreadFailure = undefined
      } else {
        resolve({ done: true, value: undefined })
      }
    }
  }

  const close = () => {
    end()
    buffer.length = 0
    unreadFailure = undefined
  }

  const emit = (item: T) => {
    if (hasEnded) {
      return
    }

    const pendingRead = pendingReads.shift()

    if (pendingRead) {
      pendingRead.resolve({ done: false, value: item })

      return
    }

    buffer.push(item)

    if (buffer.length > maxBufferSize) {
      buffer.shift()
    }
  }

  const start = async () => {
    hasStarted = true

    if (signal?.aborted) {
      close()

      return
    }

    signal?.addEventListener('abort', close, { once: true })

    try {
      await run(emit, controller.signal)
      end()
    } catch (error) {
      end({ error })
    }
  }

  const iterator: AsyncIterator<T, undefined> = {
    next: async () => {
      if (!hasStarted && !hasEnded) {
        void start()
      }

      if (buffer.length > 0) {
        return { done: false, value: buffer.shift() as T }
      }

      if (unreadFailure) {
        const { error } = unreadFailure

        unreadFailure = undefined

        throw error
      }

      if (hasEnded) {
        return { done: true, value: undefined }
      }

      return new Promise((resolve, reject) => {
        pendingReads.push({ resolve, reject })
      })
    },
    return: async () => {
      close()

      return { done: true, value: undefined }
    },
  }

  return {
    close: async () => close(),
    [Symbol.asyncIterator]: () => iterator,
  }
}

export const createGrpcStreamSubscription = <
  I extends object,
  O extends object,
  T,
>(
  params: GrpcStreamParams<I, O, T>,
): Subscription<T> => {
  const { options = {}, environment = defaultStreamEnvironment } = params
  const { onReconnect, maxReconnectAttempts = Infinity } = options

  return createAsyncSubscription<T>(async (emit, signal) => {
    let attempt = 0

    while (!signal.aborted) {
      const connectionEnd = await readConnection(params, emit, signal)

      if (signal.aborted) {
        return
      }

      const { failure, wasHealthy } = connectionEnd

      if (wasHealthy) {
        attempt = 0
      }

      const canReconnect =
        attempt < maxReconnectAttempts &&
        (!failure || canReconnectAfter(mapGrpcError(failure.error)))

      if (!canReconnect) {
        throw toStreamError(connectionEnd)
      }

      const delay = reconnectDelay(attempt, environment.random())

      attempt++
      await environment.sleep(delay, signal)

      if (!signal.aborted) {
        notify(onReconnect, attempt)
      }
    }
  }, options)
}
