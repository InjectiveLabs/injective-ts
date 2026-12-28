import type { RequestOptions } from '../types/index.js'
import type { AuthzGrant } from '../actions/authz/index.js'

const TTL_MS = 15_000

export type GrantSnapshot = {
  readonly epoch: number
  readonly granter: string
  readonly fetchedAt: number
  readonly grants: readonly AuthzGrant[]
}

export type SendLease = {
  finish(): void
  invalidate(): void
}

export type GrantCache = {
  fetch(granter: string, options?: RequestOptions): Promise<GrantSnapshot>
  take(granter: string): GrantSnapshot | undefined
  keep(snapshot: GrantSnapshot): void
  startSend(remaining: GrantSnapshot): SendLease
  clear(): void
}

export const createGrantCache = (
  fetchGrants: (
    granter: string,
    options?: RequestOptions,
  ) => Promise<readonly AuthzGrant[]>,
  now: () => number,
): GrantCache => {
  let epoch = 0
  let current: GrantSnapshot | undefined

  const startEpoch = (): number => {
    epoch += 1
    current = undefined

    return epoch
  }

  const clear = (): void => {
    startEpoch()
  }

  return {
    fetch: async (granter, options) => {
      const started = { epoch, fetchedAt: now() }

      return {
        ...started,
        granter,
        grants: await fetchGrants(granter, options),
      }
    },
    take: (granter) => {
      const snapshot = current

      current = undefined

      return snapshot?.granter === granter &&
        now() - snapshot.fetchedAt < TTL_MS
        ? snapshot
        : undefined
    },
    keep: (snapshot) => {
      if (snapshot.epoch === epoch) {
        current = snapshot
      }
    },
    startSend: (remaining) => {
      const isUpToDate = remaining.epoch === epoch
      const sendEpoch = startEpoch()

      return {
        finish: () => {
          const isAlone = isUpToDate && sendEpoch === epoch
          const finishedEpoch = startEpoch()

          if (isAlone) {
            current = { ...remaining, epoch: finishedEpoch }
          }
        },
        invalidate: clear,
      }
    },
    clear,
  }
}
