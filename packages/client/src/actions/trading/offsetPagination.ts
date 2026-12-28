import * as v from 'valibot'
import { invalid } from '../../errors/index.js'
import { CLIENT_INTERNAL, createPaginated } from '../../types/index.js'
import type { Paginated, TransportContext } from '../../types/index.js'

export type OffsetPage = {
  readonly skip: bigint
  readonly limit: number
}

export type OffsetPaginationParams<Item, T> = {
  readonly method: string
  readonly query: { readonly limit: number }
  readonly cursor?: string
  readonly fetchItems: (page: OffsetPage) => Promise<readonly Item[]>
  readonly normalize: (items: readonly Item[]) => Promise<readonly T[]>
}

const DEFAULT_LIMIT = 100

export const createOffsetPaginationEntries = (maxLimit: number) => ({
  cursor: v.optional(v.string()),
  limit: v.optional(
    v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(1),
      v.maxValue(maxLimit, `Expected at most ${maxLimit} items per page`),
    ),
    DEFAULT_LIMIT,
  ),
})

const toSkip = (rawCursor = '0'): bigint => {
  if (!/^\d+$/.test(rawCursor)) {
    throw invalid('cursor', 'The pagination cursor is malformed')
  }

  return BigInt(rawCursor)
}

export const paginateByOffset = <Item, T>(
  context: TransportContext,
  {
    query,
    method,
    cursor,
    normalize,
    fetchItems,
  }: OffsetPaginationParams<Item, T>,
): Paginated<T> => {
  const { chainId } = context[CLIENT_INTERNAL].network
  const { limit } = query

  return createPaginated(
    async (rawCursor) => {
      const skip = toSkip(rawCursor)
      const items = await fetchItems({ skip, limit })

      return {
        items: await normalize(items),
        hasMore: items.length === limit,
        nextCursor: String(skip + BigInt(items.length)),
      }
    },
    { query: { ...query, method, chainId } },
  ).from(cursor)
}
