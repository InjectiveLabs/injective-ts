import * as v from 'valibot'
import { base64urlnopad } from '@scure/base'
import type {
  PageRequest,
  PageResponse,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/query/v1beta1/pagination_pb'
import type { RawPage, PaginationRequest } from '../types/index.js'

export const createPaginationSchema = () =>
  v.object({
    limit: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
    cursor: v.optional(v.string()),
    reverse: v.optional(v.boolean(), false),
  })

export const toPageRequest = (
  { limit = 0, reverse = false }: PaginationRequest,
  rawCursor = '',
): PageRequest => ({
  reverse,
  offset: 0n,
  countTotal: false,
  limit: BigInt(limit),
  key: base64urlnopad.decode(rawCursor),
})

export const toRawPage = <T>(
  items: readonly T[],
  pagination?: PageResponse,
): RawPage<T> => ({
  items,
  nextCursor: base64urlnopad.encode(pagination?.nextKey ?? new Uint8Array()),
})
