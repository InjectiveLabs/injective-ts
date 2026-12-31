import { throwIfAborted } from '@injectivelabs/utils'
import { bigIntToNumber } from './helpers.js'
import { ChainGrpcCommonTransformer } from '../client/chain/transformers/ChainGrpcCommonTransformer.js'
import type { RequestOptions } from '@injectivelabs/utils'
import type * as InjectiveAccountsRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb'
import type * as InjectiveExplorerRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_explorer_rpc_pb'
import type * as CosmosBaseQueryV1Beta1PaginationPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/query/v1beta1/pagination_pb'
import type {
  Pagination,
  PaginationOption,
  ExchangePagination,
} from '../types/pagination.js'

/**
 * @deprecated Use ChainGrpcCommonTransformer.pageRequestToGrpcPageRequest instead
 */

export const paginationRequestFromPagination = (
  pagination?: PaginationOption,
): CosmosBaseQueryV1Beta1PaginationPb.PageRequest | undefined => {
  return ChainGrpcCommonTransformer.pageRequestToGrpcPageRequest(pagination)
}

export const pageRequestToGrpcPageRequestV2 = (
  pagination?: PaginationOption,
): CosmosBaseQueryV1Beta1PaginationPb.PageRequest | undefined => {
  return ChainGrpcCommonTransformer.pageRequestToGrpcPageRequestV2(pagination)
}

/**
 * @deprecated Use ChainGrpcCommonTransformer.paginationUint8ArrayToString instead
 */
export const paginationUint8ArrayToString = (key: any) => {
  return ChainGrpcCommonTransformer.paginationUint8ArrayToString(key)
}

/**
 * @deprecated Use ChainGrpcCommonTransformer.grpcPaginationToPagination instead
 */
export const grpcPaginationToPagination = (
  pagination: CosmosBaseQueryV1Beta1PaginationPb.PageResponse | undefined,
): Pagination => {
  return ChainGrpcCommonTransformer.grpcPaginationToPagination(pagination)
}

/**
 * @deprecated Use grpcPagingToPagingV2 instead (V1 proto package)
 */
export const grpcPagingToPaging = (
  pagination: InjectiveExplorerRpcPb.Paging | undefined,
): ExchangePagination => {
  if (!pagination) {
    return {
      to: 0,
      from: 0,
      total: 0,
    }
  }

  return {
    ...pagination,
    total: bigIntToNumber(pagination.total),
    to: parseInt(pagination.to.toString() || '0', 10),
    from: parseInt(pagination.from.toString() || '0', 10),
    countBySubaccount: bigIntToNumber(pagination.countBySubaccount),
  }
}

/**
 * Converts gRPC Paging to ExchangePagination for V2 proto packages.
 * Handles both InjectiveAccountsRpcPb.Paging and InjectiveExplorerRpcPb.Paging types.
 * Supports bigint and string types for the total and countBySubaccount fields.
 */
export const grpcPagingToPagingV2 = (
  pagination:
    | InjectiveAccountsRpcPb.Paging
    | InjectiveExplorerRpcPb.Paging
    | undefined,
): ExchangePagination => {
  if (!pagination) {
    return {
      to: 0,
      from: 0,
      total: 0,
    }
  }

  return {
    ...pagination,
    total: bigIntToNumber(pagination.total),
    to: parseInt(pagination.to.toString() || '0', 10),
    from: parseInt(pagination.from.toString() || '0', 10),
    countBySubaccount: bigIntToNumber(pagination.countBySubaccount),
  }
}

export function fetchAllWithTokenPagination<
  T extends { perPage?: number; token?: string } | undefined,
  Q extends { next: string[] },
>(
  args: T,
  method: (args: T, options?: RequestOptions) => Promise<Q>,
  resultOrOptions: Array<unknown> | RequestOptions | undefined,
  options?: RequestOptions,
): Promise<Q>
/** Legacy callbacks receive only the page arguments. */
export function fetchAllWithTokenPagination<
  T extends { perPage?: number; token?: string } | undefined,
  Q extends { next: string[] },
>(
  args: T,
  method: (args: T) => Promise<Q>,
  result?: Array<unknown>,
  options?: undefined,
): Promise<Q>
export async function fetchAllWithTokenPagination<
  T extends { perPage?: number; token?: string } | undefined,
  Q extends { next: string[] },
>(
  args: T,
  method: (args: T, options?: RequestOptions) => Promise<Q>,
  resultOrOptions: Array<unknown> | RequestOptions = [],
  options?: RequestOptions,
): Promise<Q> {
  const result = Array.isArray(resultOrOptions) ? resultOrOptions : []
  options = Array.isArray(resultOrOptions) ? options : resultOrOptions
  throwIfAborted(options?.signal)

  const response = options ? await method(args, options) : await method(args)

  throwIfAborted(options?.signal)

  const keys = Object.keys(response)
  const valueKey = keys.find(
    (key) =>
      key !== 'next' && Array.isArray(response[key as keyof typeof response]),
  ) as keyof typeof response | undefined

  if (!valueKey) {
    return response
  }

  result.push(...(response[valueKey] as Array<unknown>))

  const token = response.next[0]

  if (token) {
    return fetchAllWithTokenPagination(
      { ...args, token } as T,
      method,
      result,
      options,
    )
  }

  return { [valueKey]: result, next: [] } as unknown as Q
}

export function fetchAllWithPagination<
  T extends
    | { pagination: PaginationOption | undefined }
    | PaginationOption
    | undefined,
  Q extends { pagination: Pagination },
>(
  args: T,
  method: (args: T, options?: RequestOptions) => Promise<Q>,
  resultOrOptions: Array<unknown> | RequestOptions | undefined,
  options?: RequestOptions,
): Promise<Q>
/** Legacy callbacks receive only the page arguments. */
export function fetchAllWithPagination<
  T extends
    | { pagination: PaginationOption | undefined }
    | PaginationOption
    | undefined,
  Q extends { pagination: Pagination },
>(
  args: T,
  method: (args: T) => Promise<Q>,
  result?: Array<unknown>,
  options?: undefined,
): Promise<Q>
export async function fetchAllWithPagination<
  T extends
    | { pagination: PaginationOption | undefined }
    | PaginationOption
    | undefined,
  Q extends { pagination: Pagination },
>(
  args: T,
  method: (args: T, options?: RequestOptions) => Promise<Q>,
  resultOrOptions: Array<unknown> | RequestOptions = [],
  options?: RequestOptions,
): Promise<Q> {
  const result = Array.isArray(resultOrOptions) ? resultOrOptions : []
  options = Array.isArray(resultOrOptions) ? options : resultOrOptions
  throwIfAborted(options?.signal)

  let response = options ? await method(args, options) : await method(args)

  throwIfAborted(options?.signal)

  if (!args) {
    return response
  }

  const keys = Object.keys(response)
  const valueKey = keys.find(
    (key) => key !== 'pagination',
  ) as keyof typeof response

  result.push(...(response[valueKey] as Array<unknown>))

  if (response.pagination.next) {
    const key = response.pagination.next
    const nextArgs =
      'pagination' in args
        ? { ...args, pagination: { ...args.pagination, key } }
        : { ...args, key }

    return fetchAllWithPagination(nextArgs as T, method, result, options)
  }

  return { [valueKey]: result, pagination: response.pagination } as Q
}
