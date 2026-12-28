import { GrpcTransportError } from '../errors/index.js'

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

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()

      return
    }

    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)

    signal?.addEventListener('abort', finish, { once: true })
  })
