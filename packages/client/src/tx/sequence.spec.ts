import { it, vi, expect, describe } from 'vitest'
import { createSequenceStore, createSequenceManager } from './sequence.js'
import type { SequenceAccount, SequenceManager } from './sequence.js'

const CHAIN = 'injective-1'
const ALICE = 'inj1alice'
const BOB = 'inj1bob'

const setup = (sequence = 5n) => {
  const chain = { sequence, time: 0 }
  const fetchAccount = vi.fn(async (): Promise<SequenceAccount> => ({
    accountNumber: 42n,
    sequence: chain.sequence,
  }))
  const manager = createSequenceManager(fetchAccount, { now: () => chain.time })

  const next = async (address = ALICE) =>
    (await manager.reserve(CHAIN, address)).sequence

  const send = (address = ALICE) =>
    manager.runExclusive(CHAIN, address, async () => {
      const reservation = await manager.reserve(CHAIN, address)

      await new Promise((resolve) => setTimeout(resolve, 1))
      manager.commit(reservation)

      return reservation.sequence
    })

  return { chain, fetchAccount, manager, next, send }
}

describe('createSequenceManager', () => {
  it('counts on its own while the sequence is fresh', async () => {
    const { fetchAccount, manager, send } = setup()

    expect(await send()).toBe(5n)
    expect(await send()).toBe(6n)
    expect(await manager.reserve(CHAIN, ALICE)).toEqual({
      sequence: 7n,
      chainId: CHAIN,
      address: ALICE,
      accountNumber: 42n,
    })
    expect(fetchAccount).toHaveBeenCalledTimes(1)
  })

  it('reuses a sequence that was never committed', async () => {
    const { next } = setup()

    expect(await next()).toBe(5n)
    expect(await next()).toBe(5n)
  })

  it('serializes concurrent callers in order', async () => {
    const { fetchAccount, send } = setup()

    expect(await Promise.all([send(), send(), send(), send()])).toEqual([
      5n,
      6n,
      7n,
      8n,
    ])
    expect(fetchAccount).toHaveBeenCalledTimes(1)
  })

  it('does not block other accounts, nor the callers after a failure', async () => {
    const { manager, send } = setup()
    const failure = manager.runExclusive(CHAIN, ALICE, async () => {
      expect(await send(BOB)).toBe(5n)
      throw new Error('declined')
    })
    const queued = send()

    await expect(failure).rejects.toThrow('declined')
    expect(await queued).toBe(5n)
  })

  it('gives up the place in line when aborted', async () => {
    const { manager, send } = setup()
    const controller = new AbortController()
    let finish = () => {}
    const running = manager.runExclusive(
      CHAIN,
      ALICE,
      () => new Promise<void>((resolve) => (finish = resolve)),
    )
    const run = vi.fn(async () => {})
    const queued = manager.runExclusive(CHAIN, ALICE, run, controller.signal)
    const last = send()

    controller.abort()
    await expect(queued).rejects.toMatchObject({ code: 'CANCELLED' })

    finish()
    await running
    expect(await last).toBe(5n)
    expect(run).not.toHaveBeenCalled()
  })

  it('shares sequences and locks between managers of the same store', async () => {
    const store = createSequenceStore()
    const fetchAccount = vi.fn(async () => ({
      sequence: 5n,
      accountNumber: 42n,
    }))
    const sendWith = async (manager: SequenceManager) =>
      manager.runExclusive(CHAIN, ALICE, async () => {
        const reservation = await manager.reserve(CHAIN, ALICE)

        manager.commit(reservation)

        return reservation.sequence
      })
    const [first, second] = [
      createSequenceManager(fetchAccount, { store }),
      createSequenceManager(fetchAccount, { store }),
    ]

    expect(
      await Promise.all([sendWith(first), sendWith(second), sendWith(first)]),
    ).toEqual([5n, 6n, 7n])
    expect(fetchAccount).toHaveBeenCalledTimes(1)
  })

  it('shares the first fetch between concurrent callers', async () => {
    const { fetchAccount, next } = setup()

    expect(await Promise.all([next(), next(), next()])).toEqual([5n, 5n, 5n])
    expect(fetchAccount).toHaveBeenCalledTimes(1)
  })

  it('never goes back when it observes a stale sequence', async () => {
    const { manager, next, send } = setup()

    await send()
    manager.observe(CHAIN, ALICE, 42n, 3n)
    expect(await next()).toBe(6n)

    manager.observe(CHAIN, ALICE, 42n, 9n)
    expect(await next()).toBe(9n)
  })

  it('fetches again once the sequence is no longer fresh', async () => {
    const { chain, fetchAccount, next } = setup()

    await next()
    chain.sequence = 8n
    chain.time = 9_999
    expect(await next()).toBe(5n)

    chain.time = 10_000
    expect(await next()).toBe(8n)
    expect(fetchAccount).toHaveBeenCalledTimes(2)
  })

  it('does not go back when the chain has not caught up yet', async () => {
    const { chain, next, send } = setup()

    await send()
    await send()
    chain.time = 10_000

    expect(await next()).toBe(7n)
  })

  it('trusts the chain after being invalidated, even to go back', async () => {
    const { fetchAccount, manager, next, send } = setup()

    await send()
    await send()
    manager.invalidate(CHAIN, ALICE)

    expect(await next()).toBe(5n)
    expect(fetchAccount).toHaveBeenCalledTimes(2)
  })

  it('discards an answer that was invalidated while loading', async () => {
    const answers = [Promise.withResolvers<SequenceAccount>()]
    const fetchAccount = vi
      .fn(async (): Promise<SequenceAccount> => ({
        accountNumber: 42n,
        sequence: 9n,
      }))
      .mockImplementationOnce(() => answers[0]!.promise)
    const manager = createSequenceManager(fetchAccount)
    const reservation = manager.reserve(CHAIN, ALICE)

    await vi.waitFor(() => expect(fetchAccount).toHaveBeenCalled())
    manager.invalidate(CHAIN, ALICE)
    answers[0]!.resolve({ accountNumber: 42n, sequence: 5n })

    expect((await reservation).sequence).toBe(9n)
  })

  it('asks again after a failed fetch', async () => {
    const { fetchAccount, next } = setup()

    fetchAccount.mockRejectedValueOnce(new Error('offline'))

    await expect(next()).rejects.toThrow('offline')
    expect(await next()).toBe(5n)
  })
})
