import { MAX_TIMER_MS } from '../transport/index.js'
import { TimeoutError, GrpcTransportError } from '../errors/index.js'

export type WaitLimits = {
  readonly signal?: AbortSignal
  readonly timeout?: number
}

const abortedError = (signal: AbortSignal): GrpcTransportError =>
  new GrpcTransportError('The request was aborted', {
    code: 'CANCELLED',
    cause: signal.reason,
  })

export const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) {
    throw abortedError(signal)
  }
}

export const abortable = <T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  if (!signal) {
    return promise
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortedError(signal))

    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort))

    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

export const withDeadline = <T>(
  promise: Promise<T>,
  { signal, timeout }: WaitLimits,
): Promise<T> => {
  const waiting = abortable(promise, signal)

  if (timeout === undefined || !Number.isFinite(timeout)) {
    return waiting
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new TimeoutError(`The request timed out after ${timeout}ms`, {
            code: 'DEADLINE_EXCEEDED',
          }),
        ),
      Math.min(timeout, MAX_TIMER_MS),
    )

    waiting.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
