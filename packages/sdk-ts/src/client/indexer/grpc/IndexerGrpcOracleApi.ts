import { isAbortError } from '@injectivelabs/utils'
import { throwIfAborted } from '@injectivelabs/utils'
import * as InjectiveOracleRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_oracle_rpc_pb'
import { InjectiveOracleRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_oracle_rpc_pb.client'
import { IndexerModule } from '../types/index.js'
import { fetchAllWithTokenPagination } from '../../../utils/pagination.js'
import BaseIndexerGrpcConsumer from '../../base/BaseIndexerGrpcConsumer.js'
import { IndexerGrpcOracleTransformer } from '../transformers/IndexerGrpcOracleTransformer.js'
import type { RequestOptions } from '@injectivelabs/utils'
import type { DerivativeMarket } from '../types/derivatives.js'
import type { OracleListParams, OraclePriceV2Filter } from '../types/oracle.js'

export function derivativeMarketsToOraclePriceV2Filters(
  markets: DerivativeMarket[],
): OraclePriceV2Filter[] {
  return markets.flatMap((market) => {
    if (!('oracleBase' in market) || !('oracleQuote' in market)) {
      return []
    }

    return [
      {
        oracleType: market.oracleType,
        baseSymbol: market.oracleBase,
        quoteSymbol: market.oracleQuote,
        oracleScaleFactor: market.oracleScaleFactor,
      },
    ]
  })
}

/** The indexer falls back to 20 per page for any perPage above this. */
const MAX_ORACLE_LIST_PER_PAGE = 200

/**
 * @category Indexer Grpc API
 */
export class IndexerGrpcOracleApi extends BaseIndexerGrpcConsumer {
  protected module: string = IndexerModule.Oracle

  private get client() {
    return this.initClient(InjectiveOracleRPCClient)
  }

  /**
   * Sends no filters, so the indexer returns only the first page (up to 400 oracles).
   * For filters or the full list, use `fetchOracleListWithPagination` or `fetchAllOracles`.
   */
  async fetchOracleList(options?: RequestOptions) {
    const { oracles } = await this.fetchOracleListWithPagination({}, options)

    return oracles
  }

  /**
   * @param params.oracleType - lowercase indexer oracle type (e.g. 'pythpro'), not the chain OracleType enum
   * @param params.token - pass the previous response's `next[0]` to fetch the next page
   * @param params.perPage - max 200 (larger values are clamped, since the indexer falls back to 20 above 200). Send the same value on every page: without it the indexer returns 400 on the first page but only 20 on later ones
   */
  async fetchOracleListWithPagination(
    params: OracleListParams = {},
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { symbol, oracleType, perPage, token } = params
    const request = InjectiveOracleRpcPb.OracleListRequest.create()

    if (symbol) {
      request.symbol = symbol
    }

    if (oracleType) {
      request.oracleType = oracleType
    }

    if (perPage) {
      request.perPage = Math.min(perPage, MAX_ORACLE_LIST_PER_PAGE)
    }

    if (token) {
      request.token = token
    }

    const response = await this.executeGrpcCall<
      InjectiveOracleRpcPb.OracleListRequest,
      InjectiveOracleRpcPb.OracleListResponse
    >(request, this.client.oracleList.bind(this.client), options)

    return IndexerGrpcOracleTransformer.oracleListResponseToOracleList(response)
  }

  async fetchAllOracles(
    params: Omit<OracleListParams, 'token'> = {},
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { perPage = MAX_ORACLE_LIST_PER_PAGE, ...filters } = params

    return fetchAllWithTokenPagination(
      { ...filters, perPage },
      this.fetchOracleListWithPagination.bind(this),
      options,
    )
  }

  async fetchOraclePrice(
    {
      baseSymbol,
      quoteSymbol,
      oracleScaleFactor,
      oracleType,
    }: {
      baseSymbol: string
      quoteSymbol: string
      oracleType: string
      oracleScaleFactor?: number
    },
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const request = InjectiveOracleRpcPb.PriceRequest.create()

    request.baseSymbol = baseSymbol
    request.quoteSymbol = quoteSymbol
    request.oracleType = oracleType

    if (oracleScaleFactor) {
      request.oracleScaleFactor = oracleScaleFactor
    }

    const response = await this.executeGrpcCall<
      InjectiveOracleRpcPb.PriceRequest,
      InjectiveOracleRpcPb.PriceResponse
    >(request, this.client.price.bind(this.client), options)

    return response
  }

  async fetchOraclePriceV2(
    filters: OraclePriceV2Filter[],
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const request = InjectiveOracleRpcPb.PriceV2Request.create()

    request.filters = filters.map((filter) => {
      const pricePayload = InjectiveOracleRpcPb.PricePayloadV2.create()

      pricePayload.baseSymbol = filter.baseSymbol
      pricePayload.quoteSymbol = filter.quoteSymbol
      pricePayload.oracleType = filter.oracleType
      pricePayload.oracleScaleFactor = filter.oracleScaleFactor

      return pricePayload
    })

    const response = await this.executeGrpcCall<
      InjectiveOracleRpcPb.PriceV2Request,
      InjectiveOracleRpcPb.PriceV2Response
    >(request, this.client.priceV2.bind(this.client), options)

    return IndexerGrpcOracleTransformer.priceV2ResponseToPriceV2(response)
  }

  async fetchOraclePriceNoThrow(
    {
      baseSymbol,
      quoteSymbol,
      oracleScaleFactor,
      oracleType,
    }: {
      baseSymbol: string
      quoteSymbol: string
      oracleType: string
      oracleScaleFactor?: number
    },
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const request = InjectiveOracleRpcPb.PriceRequest.create()

    request.baseSymbol = baseSymbol
    request.quoteSymbol = quoteSymbol
    request.oracleType = oracleType

    if (oracleScaleFactor) {
      request.oracleScaleFactor = oracleScaleFactor
    }

    try {
      const response = await this.executeGrpcCall<
        InjectiveOracleRpcPb.PriceRequest,
        InjectiveOracleRpcPb.PriceResponse
      >(request, this.client.price.bind(this.client), options)

      return response
    } catch (e: unknown) {
      if (isAbortError(e)) {
        throw e
      }
      if ((e as any).message.includes('object not found')) {
        return {
          price: '0',
        }
      }

      throw e
    }
  }
}
