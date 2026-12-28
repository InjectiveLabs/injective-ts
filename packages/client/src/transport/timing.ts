export type BackoffLimits = {
  readonly baseMs: number
  readonly maxMs: number
}

// Timers overflow above this and fire immediately.
export const MAX_TIMER_MS = 2 ** 31 - 1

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

export const backoffDelay = (
  attempt: number,
  random: number,
  { baseMs, maxMs }: BackoffLimits,
): number => {
  const delay = Math.min(baseMs * 2 ** attempt, maxMs)

  return delay / 2 + (delay / 2) * random
}
