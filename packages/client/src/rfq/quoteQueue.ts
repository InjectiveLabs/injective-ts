import { createAsyncSubscription } from '../transport/index.js'
import type { Subscription } from '../types/index.js'

export type Queue<T> = {
  readonly subscription: Subscription<T>
  push(item: T): void
  end(error?: Error): void
}

const DEFAULT_MAX_BUFFER_SIZE = 256

export const createQueue = <T>(
  onClose: () => void,
  maxBufferSize: number = DEFAULT_MAX_BUFFER_SIZE,
): Queue<T> => {
  const early: T[] = []
  let emit: ((item: T) => void) | undefined
  let finish: (() => void) | undefined
  let outcome: { readonly error?: Error } | undefined

  const subscription = createAsyncSubscription<T>(
    (onItem, signal) =>
      new Promise<void>((resolve, reject) => {
        emit = onItem
        early.splice(0).forEach(onItem)
        finish = () => (outcome?.error ? reject(outcome.error) : resolve())
        signal.addEventListener(
          'abort',
          () => {
            onClose()
            resolve()
          },
          { once: true },
        )

        if (outcome) {
          finish()
        }
      }),
    { maxBufferSize },
  )

  return {
    push: (item) => {
      if (emit) {
        emit(item)
      } else {
        early.push(item)

        if (early.length > maxBufferSize) {
          early.shift()
        }
      }
    },
    end: (error) => {
      outcome ??= { error }
      finish?.()
    },
    subscription: {
      ...subscription,
      close: () => {
        onClose()

        return subscription.close()
      },
    },
  }
}
