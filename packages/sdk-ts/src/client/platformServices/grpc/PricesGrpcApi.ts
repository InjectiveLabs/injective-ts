import { throwIfAborted } from '@injectivelabs/utils'
import * as PlatformServicesPricesPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_prices_service_pb'
import { PricesServiceClient } from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_prices_service_pb.client'
import BaseGrpcConsumer from '../../base/BaseGrpcConsumer.js'
import { PlatformServicesGrpcPricesTransformer } from '../transformers/index.js'
import type { RequestOptions } from '@injectivelabs/utils'
import type {
  PlatformServicesPricesParams,
  PlatformServicesPriceAtParams,
  PlatformServicesPricesAtParams,
  PlatformServicesPriceHistoryParams,
} from '../types/index.js'

export class PricesGrpcApi extends BaseGrpcConsumer {
  protected module: string = 'platform-services'

  private get client() {
    return this.initClient(PricesServiceClient)
  }

  async fetchPriceAt(
    params: PlatformServicesPriceAtParams,
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { network, denoms, time } = params
    const request = PlatformServicesPricesPb.PriceAtRequest.create({
      network,
      denoms,
      time,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesPricesPb.PriceAtRequest,
      PlatformServicesPricesPb.PriceAtResponse
    >(request, this.client.priceAt.bind(this.client), options)

    return PlatformServicesGrpcPricesTransformer.grpcPricesToPrices(response)
  }

  async fetchPricesAt(
    params: PlatformServicesPricesAtParams,
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { network, denoms, times } = params
    const request = PlatformServicesPricesPb.PricesAtRequest.create({
      network,
      denoms,
      times,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesPricesPb.PricesAtRequest,
      PlatformServicesPricesPb.PricesAtResponse
    >(request, this.client.pricesAt.bind(this.client), options)

    return PlatformServicesGrpcPricesTransformer.grpcPricesAtToPricesAt(
      response,
    )
  }

  async fetchPriceHistory(
    params: PlatformServicesPriceHistoryParams,
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { network, denoms, period } = params
    const request = PlatformServicesPricesPb.PriceHistoryRequest.create({
      network,
      denoms,
      period,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesPricesPb.PriceHistoryRequest,
      PlatformServicesPricesPb.PriceHistoryResponse
    >(request, this.client.priceHistory.bind(this.client), options)

    return PlatformServicesGrpcPricesTransformer.grpcPriceHistoryToPriceHistory(
      response,
    )
  }

  async fetchLatestPrices(
    params: PlatformServicesPricesParams,
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { network, denoms } = params
    const request = PlatformServicesPricesPb.LatestPricesRequest.create({
      network,
      denoms,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesPricesPb.LatestPricesRequest,
      PlatformServicesPricesPb.LatestPricesResponse
    >(request, this.client.latestPrices.bind(this.client), options)

    return PlatformServicesGrpcPricesTransformer.grpcPricesToPrices(response)
  }
}
