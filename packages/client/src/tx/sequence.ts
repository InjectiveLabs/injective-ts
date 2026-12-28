import { abortable, throwIfAborted } from './async.js'
import type { RequestOptions } from '../types/index.js'

export type SequenceReservation = {
  readonly chainId: string
  readonly address: string
  readonly accountNumber: bigint
  readonly sequence: bigint
}

export type SequenceAccount = {
  readonly accountNumber: bigint
  readonly sequence: bigint
}

export type SequenceFetchOptions = Omit<RequestOptions, 'signal'>

export type SequenceAccountFetcher = (
  chainId: string,
  address: string,
  options?: SequenceFetchOptions,
) => Promise<SequenceAccount>

type SequenceState = SequenceAccount & {
  readonly updatedAt: number
}

export type SequenceStore = {
  readonly states: Map<string, SequenceState>
  readonly fetches: Map<string, Promise<SequenceAccount>>
  readonly queues: Map<string, Promise<void>>
}

export type SequenceManagerOptions = {
  readonly freshnessMs?: number
  readonly now?: () => number
  readonly store?: SequenceStore
}

/** Hands out the sequences of the accounts that sign transactions. */
export type SequenceManager = {
  /**
   * Returns the next sequence. It stays the next one until `commit`, so a
   * transaction that was never accepted leaves no gap. Run `reserve` to
   * `commit` inside of `runExclusive`.
   */
  reserve(
    chainId: string,
    address: string,
    options?: SequenceFetchOptions,
  ): Promise<SequenceReservation>
  /** Marks the sequence as used, once the node accepted the transaction. */
  commit(reservation: SequenceReservation): void
  /** Forgets the account, so that the next `reserve` asks the chain. */
  invalidate(chainId: string, address: string): void
  /** Records a sequence learned elsewhere. Ignored when behind the known one. */
  observe(
    chainId: string,
    address: string,
    accountNumber: bigint,
    sequence: bigint,
  ): void
  /**
   * Runs one function at a time per account, in call order. Not reentrant:
   * nesting it for the same account never resolves. Aborting the signal gives
   * up the place in line, but does not interrupt a function that is running.
   */
  runExclusive<T>(
    chainId: string,
    address: string,
    run: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>
}

const DEFAULT_FRESHNESS_MS = 10_000

const accountKey = (chainId: string, address: string): string =>
  `${chainId}/${address}`

export const createSequenceStore = (): SequenceStore => ({
  states: new Map(),
  fetches: new Map(),
  queues: new Map(),
})

export const createSequenceManager = (
  fetchAccount: SequenceAccountFetcher,
  {
    now = Date.now,
    store = createSequenceStore(),
    freshnessMs = DEFAULT_FRESHNESS_MS,
  }: SequenceManagerOptions = {},
): SequenceManager => {
  const { states, queues, fetches } = store

  const record = (key: string, account: SequenceAccount): SequenceAccount => {
    const known = states.get(key)

    if (known && known.sequence > account.sequence) {
      return known
    }

    const { accountNumber, sequence } = account

    states.set(key, { sequence, accountNumber, updatedAt: now() })

    return account
  }

  const isFetchStillCurrent = (
    key: string,
    loading: Promise<SequenceAccount>,
  ): boolean => fetches.get(key) === loading

  const refresh = (
    chainId: string,
    address: string,
    options?: SequenceFetchOptions,
  ): Promise<SequenceAccount> => {
    const key = accountKey(chainId, address)
    const pending = fetches.get(key)

    if (pending) {
      return pending
    }

    const loading: Promise<SequenceAccount> = Promise.resolve().then(
      async () => {
        try {
          const account = await fetchAccount(chainId, address, options)

          return isFetchStillCurrent(key, loading)
            ? record(key, account)
            : refresh(chainId, address, options)
        } finally {
          if (isFetchStillCurrent(key, loading)) {
            fetches.delete(key)
          }
        }
      },
    )

    fetches.set(key, loading)

    return loading
  }

  return {
    reserve: async (chainId, address, options) => {
      const known = states.get(accountKey(chainId, address))
      const { accountNumber, sequence } =
        known && now() - known.updatedAt < freshnessMs
          ? known
          : await refresh(chainId, address, options)

      return { chainId, address, accountNumber, sequence }
    },
    commit: ({ chainId, address, accountNumber, sequence }) => {
      record(accountKey(chainId, address), {
        accountNumber,
        sequence: sequence + 1n,
      })
    },
    invalidate: (chainId, address) => {
      const key = accountKey(chainId, address)

      states.delete(key)
      fetches.delete(key)
    },
    observe: (chainId, address, accountNumber, sequence) => {
      record(accountKey(chainId, address), { accountNumber, sequence })
    },
    runExclusive: async (chainId, address, run, signal) => {
      const key = accountKey(chainId, address)
      const previous = queues.get(key) ?? Promise.resolve()
      const turn = previous.then(() => {
        throwIfAborted(signal)

        return run()
      })
      const leave = () => {
        if (queues.get(key) === settled) {
          queues.delete(key)
        }
      }
      const settled: Promise<void> = turn.then(leave, leave)

      queues.set(key, settled)
      await abortable(previous, signal)

      return turn
    },
  }
}
