import { RpcError } from '@protobuf-ts/runtime-rpc'
import { GrpcWebFetchTransport } from '@protobuf-ts/grpcweb-transport'
import { mapGrpcError, HttpTransportError } from '../errors/index.js'
import type { RpcOptions, RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { MapGrpcErrorOptions } from '../errors/index.js'
import type { RequestOptions, TransportInternals } from '../types/index.js'

export type RequestHeaders =
  | Record<string, string>
  | (() => Record<string, string> | Promise<Record<string, string>>)

export type GrpcTransportOptions = {
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: RequestHeaders
  readonly timeout?: number
}

export type RetryEnvironment = {
  random(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export type DeadlineRequestOptions = RequestOptions & {
  readonly timeout: number
}

export type GrpcReadOptions = RequestOptions & MapGrpcErrorOptions

export type GrpcCall<T> = (options: RpcOptions) => PromiseLike<T>

type RequestGuard = {
  readonly signal: AbortSignal
  dispose(): void
  race<T>(promise: Promise<T>): Promise<T>
  toRpcError(error: unknown): RpcError
}

const DEFAULT_RETRIES = 2
const DEFAULT_TX_TIMEOUT_MS = 30_000
const BASE_RETRY_DELAY_MS = 200
const MAX_RETRY_DELAY_MS = 5_000

// Timers overflow above this and fire immediately.
const MAX_TIMER_MS = 2 ** 31 - 1

const HTTP_STATUS_TO_GRPC_CODE: Partial<Record<number, string>> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  429: 'RESOURCE_EXHAUSTED',
  502: 'UNAVAILABLE',
  503: 'UNAVAILABLE',
  504: 'DEADLINE_EXCEEDED',
}

const isTransientCode = (code: string): boolean =>
  code === 'ABORTED' ||
  code === 'UNAVAILABLE' ||
  code === 'DEADLINE_EXCEEDED' ||
  code === 'RESOURCE_EXHAUSTED'

const rpcError = (code: string, message: string, cause?: unknown): RpcError =>
  Object.assign(new RpcError(message, code), { cause })

const cancelledError = (signal?: AbortSignal): RpcError =>
  rpcError('CANCELLED', 'The request was aborted', signal?.reason)

const timeoutMs = (timeout?: number | Date): number | undefined => {
  const ms = timeout instanceof Date ? timeout.getTime() - Date.now() : timeout

  return ms === undefined || !Number.isFinite(ms)
    ? undefined
    : Math.min(Math.max(ms, 0), MAX_TIMER_MS)
}

const createRequestGuard = ({ abort, timeout }: RpcOptions): RequestGuard => {
  const controller = new AbortController()
  const { signal } = controller
  const ms = timeoutMs(timeout)
  const onAbort = () => controller.abort(cancelledError(abort))
  const timer =
    ms === undefined
      ? undefined
      : setTimeout(
          () =>
            controller.abort(
              rpcError(
                'DEADLINE_EXCEEDED',
                `The request timed out after ${ms}ms`,
              ),
            ),
          ms,
        )

  if (abort?.aborted) {
    onAbort()
  } else {
    abort?.addEventListener('abort', onAbort, { once: true })
  }

  return {
    signal,
    dispose: () => {
      clearTimeout(timer)
      abort?.removeEventListener('abort', onAbort)
    },
    race: (promise) =>
      new Promise((resolve, reject) => {
        const onGuardAbort = () => reject(signal.reason)

        signal.addEventListener('abort', onGuardAbort, { once: true })
        promise
          .then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', onGuardAbort))
      }),
    toRpcError: (error) => {
      if (signal.aborted) {
        return signal.reason
      }

      return error instanceof RpcError
        ? error
        : rpcError(
            'UNAVAILABLE',
            error instanceof Error ? error.message : String(error),
            error,
          )
    },
  }
}

const mergeHeaders = async (
  callHeaders: HeadersInit | undefined,
  clientHeaders: RequestHeaders | undefined,
): Promise<Headers> => {
  const headers = new Headers(callHeaders)
  const defaults =
    typeof clientHeaders === 'function' ? await clientHeaders() : clientHeaders

  for (const [name, value] of Object.entries(defaults ?? {})) {
    if (!headers.has(name)) {
      headers.set(name, value)
    }
  }

  return headers
}

const assertHttpOk = (response: Response): void => {
  const grpcStatus = response.headers.get('grpc-status')

  if (response.ok || (grpcStatus !== null && grpcStatus !== '0')) {
    return
  }

  const { status } = response
  const message = `The server answered with HTTP ${status}`

  throw rpcError(
    HTTP_STATUS_TO_GRPC_CODE[status] ?? 'UNKNOWN',
    message,
    new HttpTransportError(message, { status }),
  )
}

const guardResponse = (response: Response, guard: RequestGuard): Response => {
  if (!response.body) {
    return response
  }

  const reader = response.body.getReader()
  const cancel = () => {
    reader.cancel().catch(() => undefined)
  }

  guard.signal.addEventListener('abort', cancel, { once: true })

  const body = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        const { done, value } = await reader.read()

        guard.signal.throwIfAborted()

        if (done) {
          controller.close()
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        controller.error(guard.toRpcError(error))
      }
    },
    cancel,
  })

  return new Response(body, response)
}

/**
 * `GrpcWebFetchTransport` reports everything it does not recognize as
 * `INTERNAL`, which would make a lost connection look like a server bug. It
 * passes on `RpcError`s though, so classify failures before it sees them.
 */
const createGuardedFetch =
  (
    { headers, fetch: customFetch }: GrpcTransportOptions,
    guard: RequestGuard,
  ): typeof globalThis.fetch =>
  async (input, init) => {
    const requestHeaders = await guard.race(
      mergeHeaders(init?.headers, headers),
    )

    guard.signal.throwIfAborted()

    try {
      const request = customFetch ?? globalThis.fetch
      const response = await guard.race(
        request(input, { ...init, headers: requestHeaders }),
      )

      assertHttpOk(response)

      return guardResponse(response, guard)
    } catch (error) {
      throw guard.toRpcError(error)
    }
  }

export const createGrpcTransport = (
  baseUrl: string,
  options: GrpcTransportOptions = {},
): RpcTransport => {
  const transport = new GrpcWebFetchTransport({ baseUrl })

  const guardCall = (callOptions: RpcOptions) => {
    const guard = createRequestGuard(callOptions)

    return {
      guard,
      callOptions: {
        ...callOptions,
        abort: guard.signal,
        fetch: createGuardedFetch(options, guard),
        // Would only add a `grpc-timeout` header, which the CORS policy of the
        // public chain endpoints does not allow. The guard enforces it instead.
        timeout: undefined,
      },
    }
  }

  return {
    mergeOptions: (callOptions) => transport.mergeOptions(callOptions),
    unary: (method, input, rpcOptions) => {
      const { guard, callOptions } = guardCall({
        ...rpcOptions,
        timeout: rpcOptions.timeout ?? options.timeout,
      })
      const call = transport.unary(method, input, callOptions)

      call.status.then(guard.dispose, guard.dispose)

      return call
    },
    serverStreaming: (method, input, rpcOptions) => {
      const { guard, callOptions } = guardCall(rpcOptions)
      const call = transport.serverStreaming(method, input, callOptions)

      call.status.then(guard.dispose, guard.dispose)

      return call
    },
    duplex: (method) => transport.duplex(method),
    clientStreaming: (method) => transport.clientStreaming(method),
  }
}

const toRpcOptions = ({
  signal,
  timeout,
  headers,
}: RequestOptions): RpcOptions => ({
  ...(signal && { abort: signal }),
  ...(headers && { meta: headers }),
  ...(timeout !== undefined && { timeout }),
})

const defaultRetryEnvironment: RetryEnvironment = {
  random: () => Math.random(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, ms)

      signal?.addEventListener('abort', finish, { once: true })
    }),
}

const retryDelay = (attempt: number, random: number): number => {
  const delay = Math.min(BASE_RETRY_DELAY_MS * 2 ** attempt, MAX_RETRY_DELAY_MS)

  return delay / 2 + (delay / 2) * random
}

export const resolveReadOptions = (
  { retries }: Pick<TransportInternals, 'retries'>,
  options: RequestOptions = {},
): RequestOptions => ({ ...options, retries: options.retries ?? retries })

export const resolveTxOptions = (
  internals: Pick<TransportInternals, 'retries' | 'timeout'>,
  options: RequestOptions = {},
): DeadlineRequestOptions => ({
  ...resolveReadOptions(internals, options),
  timeout: options.timeout ?? internals.timeout ?? DEFAULT_TX_TIMEOUT_MS,
})

export const executeGrpcRead = async <T>(
  call: GrpcCall<T>,
  options: GrpcReadOptions = {},
  environment: RetryEnvironment = defaultRetryEnvironment,
): Promise<T> => {
  const { signal, txHash, retries = DEFAULT_RETRIES } = options

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) {
      throw mapGrpcError(cancelledError(signal), { txHash })
    }

    try {
      return await call(toRpcOptions(options))
    } catch (error) {
      const canRetry =
        attempt < retries &&
        error instanceof RpcError &&
        isTransientCode(error.code)

      if (!canRetry) {
        throw mapGrpcError(error, { txHash })
      }
    }

    await environment.sleep(retryDelay(attempt, environment.random()), signal)
  }
}

export const executeGrpcWrite = async <T>(
  call: GrpcCall<T>,
  options: RequestOptions = {},
): Promise<T> => {
  if (options.signal?.aborted) {
    throw mapGrpcError(cancelledError(options.signal))
  }

  try {
    return await call(toRpcOptions(options))
  } catch (error) {
    throw mapGrpcError(error)
  }
}
