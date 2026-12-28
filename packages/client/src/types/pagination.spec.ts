import { it, vi, expect, describe } from 'vitest'
import { encodeCursor, createPaginated } from './pagination.js'
import { ValidationError, UnexpectedResponseError } from '../errors/index.js'
import type { Page, FetchPage, Paginated } from './pagination.js'

const QUERY = { method: 'balances', address: 'inj1a', limit: 2n }

const PAGES = [['a', 'b'], ['c', 'd'], ['e']]

const fetchByOffset: FetchPage<string> = async (cursor = '0') => {
  const index = Number(cursor)

  return {
    items: PAGES[index] ?? [],
    nextCursor: index + 1 < PAGES.length ? String(index + 1) : '',
  }
}

const collect = async <T>(paginated: Paginated<T>): Promise<Page<T>[]> => {
  const pages: Page<T>[] = []

  for await (const page of paginated) {
    pages.push(page)
  }

  return pages
}

describe('createPaginated', () => {
  it('iterates over every page, as many times as asked', async () => {
    const paginated = createPaginated(fetchByOffset, { query: QUERY })

    for (let round = 0; round < 2; round++) {
      const pages = await collect(paginated)

      expect(pages.map(({ items }) => items)).toEqual(PAGES)
      expect(pages.at(-1)).not.toHaveProperty('nextCursor')
    }
  })

  it('only fetches what is consumed', async () => {
    const fetchPage = vi.fn(fetchByOffset)

    for await (const page of createPaginated(fetchPage, { query: QUERY })) {
      expect(page.items).toEqual(['a', 'b'])
      break
    }

    expect(fetchPage).toHaveBeenCalledTimes(1)
  })

  it('resumes from a cursor', async () => {
    const paginated = createPaginated(fetchByOffset, { query: QUERY })
    const { nextCursor } = await paginated.firstPage()
    const sameQuery = { limit: 2n, address: 'inj1a', method: 'balances' }
    const other = createPaginated(fetchByOffset, { query: sameQuery })

    expect(nextCursor).toMatch(/^[\w-]+$/)
    expect((await other.from(nextCursor).firstPage()).items).toEqual(['c', 'd'])
    expect(await collect(other.from(nextCursor))).toHaveLength(2)
    expect(await collect(other.from(nextCursor).from())).toHaveLength(3)
  })

  it('rejects cursors of other queries', async () => {
    const { nextCursor } = await createPaginated(fetchByOffset, {
      query: QUERY,
    }).firstPage()
    const other = createPaginated(fetchByOffset, {
      query: { ...QUERY, address: 'inj1b' },
    })

    expect(() => other.from(nextCursor)).toThrow('different query')
  })

  it.each(['', 'garbage', '%%%', 'e30', encodeCursor('', QUERY)])(
    'rejects the malformed cursor %j',
    (cursor) => {
      const paginated = createPaginated(fetchByOffset, { query: QUERY })

      expect(() => paginated.from(cursor)).toThrow(ValidationError)
    },
  )

  it('stops when the server repeats a cursor', async () => {
    const cursors = ['1', '2', '1']
    const fetchPage = vi.fn(async () => ({
      items: [],
      nextCursor: cursors.shift(),
    }))

    await expect(
      collect(createPaginated(fetchPage, { query: QUERY })),
    ).rejects.toThrow('same cursor twice')
    expect(fetchPage).toHaveBeenCalledTimes(3)
  })

  it('stops when the server returns the cursor it was resumed from', async () => {
    const paginated = createPaginated(
      async () => ({ items: [], nextCursor: '1' }),
      { query: QUERY },
    ).from(encodeCursor('1', QUERY))

    await expect(paginated.firstPage()).rejects.toThrow(UnexpectedResponseError)
  })

  it('does not end early when the next cursor is missing', async () => {
    const paginated = createPaginated(
      async () => ({ items: ['a'], hasMore: true }),
      { query: QUERY },
    )

    await expect(collect(paginated)).rejects.toThrow('next cursor')
  })
})
