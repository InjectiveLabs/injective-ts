import { InjectiveClientError } from '../../errors/index.js'
import {
  sleep,
  reconnectDelay,
  canReconnectAfter,
} from '../../transport/index.js'

export type RetryTransientOptions = {
  readonly signal: AbortSignal
  readonly maxReconnectAttempts?: number
}

export const retryTransient = async <T>(
  run: () => Promise<T>,
  { signal, maxReconnectAttempts = Infinity }: RetryTransientOptions,
): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const canRetry =
        !signal.aborted &&
        attempt < maxReconnectAttempts &&
        error instanceof InjectiveClientError &&
        canReconnectAfter(error)

      if (!canRetry) {
        throw error
      }
    }

    await sleep(reconnectDelay(attempt, Math.random()), signal)
  }
}
