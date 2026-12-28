import { sha256 } from '@noble/hashes/sha2'
import { base64urlnopad } from '@scure/base'
import { bytesToUtf8, utf8ToBytes } from '@noble/hashes/utils'
import { invalid, UnexpectedResponseError } from '../errors/index.js'

declare const paginationCursorBrand: unique symbol

/** Opaque position in a list. Only valid for the query that returned it. */
export type PaginationCursor = string & {
  readonly [paginationCursorBrand]: true
}

export type Page<T> = {
  readonly items: readonly T[]
  /** Absent on the last page. */
  readonly nextCursor?: PaginationCursor
}

export type Paginated<T> = AsyncIterable<Page<T>> & {
  firstPage(): Promise<Page<T>>
  /** Resumes from a page's `nextCursor`. No cursor means from the start. */
  from(cursor?: string): Paginated<T>
}

export type PaginationRequest = {
  /** Items per page. The node picks one when omitted. */
  readonly limit?: number
  /** A page's `nextCursor`, to resume from. */
  readonly cursor?: string
  /** Lists in descending order. */
  readonly reverse?: boolean
}

export type RawPage<T> = {
  readonly items: readonly T[]
  readonly nextCursor?: string
  readonly hasMore?: boolean
}

export type FetchPage<T> = (cursor: string | undefined) => Promise<RawPage<T>>

export type PaginatedOptions = {
  readonly query: unknown
}

const CURSOR_VERSION = 1

const canonicalize = (value: unknown): unknown => {
  if (typeof value === 'bigint') {
    return { bigint: value.toString() }
  }

  if (Array.isArray(value)) {
    return value.map(canonicalize)
  }

  if (typeof value !== 'object' || value === null) {
    return value
  }

  return Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, entry]) => [key, canonicalize(entry)])
}

const fingerprintQuery = (query: unknown): string => {
  const json = JSON.stringify(canonicalize(query)) ?? ''

  return base64urlnopad.encode(sha256(utf8ToBytes(json)).slice(0, 8))
}

export const encodeCursor = (
  rawCursor: string,
  query: unknown,
): PaginationCursor => {
  const payload = [CURSOR_VERSION, fingerprintQuery(query), rawCursor]

  return base64urlnopad.encode(
    utf8ToBytes(JSON.stringify(payload)),
  ) as PaginationCursor
}

const invalidCursor = (message: string, cause?: unknown) =>
  invalid('cursor', message, cause)

const parseCursor = (cursor: string): unknown => {
  try {
    return JSON.parse(bytesToUtf8(base64urlnopad.decode(cursor)))
  } catch (error) {
    throw invalidCursor('The pagination cursor is malformed', error)
  }
}

export const decodeCursor = (cursor: string, query: unknown): string => {
  const payload = parseCursor(cursor)

  if (!Array.isArray(payload) || payload[0] !== CURSOR_VERSION) {
    throw invalidCursor('The pagination cursor is malformed')
  }

  const [, fingerprint, rawCursor] = payload

  if (typeof rawCursor !== 'string' || rawCursor === '') {
    throw invalidCursor('The pagination cursor is malformed')
  }

  if (fingerprint !== fingerprintQuery(query)) {
    throw invalidCursor('The pagination cursor belongs to a different query')
  }

  return rawCursor
}

const paginateFrom = <T>(
  fetchPage: FetchPage<T>,
  query: unknown,
  start: string | undefined,
): Paginated<T> => {
  const fetchNext = async (cursor: string | undefined, seen: Set<string>) => {
    const { items, hasMore, nextCursor } = await fetchPage(cursor)

    if (!nextCursor || hasMore === false) {
      if (hasMore) {
        throw new UnexpectedResponseError(
          'The server did not return the next cursor',
        )
      }

      return { page: { items }, rawCursor: undefined }
    }

    if (seen.has(nextCursor)) {
      throw new UnexpectedResponseError(
        'The server returned the same cursor twice',
      )
    }

    seen.add(nextCursor)

    return {
      page: { items, nextCursor: encodeCursor(nextCursor, query) },
      rawCursor: nextCursor,
    }
  }

  const seenAtStart = () => new Set(start === undefined ? [] : [start])

  return {
    firstPage: async () => (await fetchNext(start, seenAtStart())).page,
    from: (cursor) =>
      paginateFrom(
        fetchPage,
        query,
        cursor === undefined ? undefined : decodeCursor(cursor, query),
      ),
    async *[Symbol.asyncIterator]() {
      const seen = seenAtStart()
      let cursor = start

      do {
        const { page, rawCursor } = await fetchNext(cursor, seen)

        yield page
        cursor = rawCursor
      } while (cursor !== undefined)
    },
  }
}

export const createPaginated = <T>(
  fetchPage: FetchPage<T>,
  { query }: PaginatedOptions,
): Paginated<T> => paginateFrom(fetchPage, query, undefined)
