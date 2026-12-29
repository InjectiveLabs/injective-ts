import type { AuthzGrant } from '../actions/authz/index.js'

const TTL_MS = 15_000

const PENDING_MS = 60_000

export type GrantSnapshot = {
  readonly epoch?: number
  readonly granter: string
  readonly fetchedAt: number
  readonly grants: readonly AuthzGrant[]
}

export type SendLease = {
  finish(): void
  invalidate(): void
}

export type GrantChange = {
  onBroadcast(): void
  onSettled(): void
}

export type GrantCache = {
  load(
    granter: string,
    fetchGrants: () => Promise<readonly AuthzGrant[]>,
  ): Promise<GrantSnapshot>
  take(granter: string): GrantSnapshot | undefined
  keep(snapshot: GrantSnapshot): void
  startSend(remaining: GrantSnapshot): SendLease
  trackChange(granter: string): GrantChange
  clear(granter: string): void
}

type GranterEntry = {
  readonly epoch: number
  readonly current?: GrantSnapshot
}

type PendingChange = {
  readonly granter: string
  readonly expiresAt: number
}

export const createGrantCache = (now: () => number): GrantCache => {
  const entries = new Map<string, GranterEntry>()
  const changes = new Map<GrantChange, PendingChange>()

  const getEntry = (granter: string): GranterEntry =>
    entries.get(granter) ?? { epoch: 0 }

  const hasPendingChange = (granter: string): boolean =>
    [...changes.values()].some(
      (change) => change.granter === granter && now() < change.expiresAt,
    )

  const startEpoch = (granter: string): number => {
    const epoch = getEntry(granter).epoch + 1

    entries.set(granter, { epoch })

    return epoch
  }

  const clear = (granter: string): void => {
    startEpoch(granter)
  }

  return {
    load: async (granter, fetchGrants) => {
      const epoch = hasPendingChange(granter)
        ? undefined
        : getEntry(granter).epoch
      const fetchedAt = now()

      return { epoch, granter, fetchedAt, grants: await fetchGrants() }
    },
    take: (granter) => {
      const { epoch, current } = getEntry(granter)

      entries.set(granter, { epoch })

      return current && now() - current.fetchedAt < TTL_MS ? current : undefined
    },
    keep: (snapshot) => {
      const { epoch, granter } = snapshot

      if (epoch !== undefined && epoch === getEntry(granter).epoch) {
        entries.set(granter, { epoch, current: snapshot })
      }
    },
    startSend: (remaining) => {
      const { granter } = remaining
      const isUpToDate = remaining.epoch === getEntry(granter).epoch
      const sendEpoch = startEpoch(granter)

      return {
        finish: () => {
          const isAlone = isUpToDate && sendEpoch === getEntry(granter).epoch
          const epoch = startEpoch(granter)

          if (isAlone) {
            entries.set(granter, { epoch, current: { ...remaining, epoch } })
          }
        },
        invalidate: () => clear(granter),
      }
    },
    trackChange: (granter) => {
      const change: GrantChange = {
        onBroadcast: () => {
          changes.set(change, { granter, expiresAt: now() + PENDING_MS })
          clear(granter)
        },
        onSettled: () => {
          if (changes.delete(change)) {
            clear(granter)
          }
        },
      }

      return change
    },
    clear,
  }
}
