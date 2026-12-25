import { throwIfAborted } from '@injectivelabs/utils'
import * as PlatformServicesPortfolioPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_portfolio_service_pb'
import { PortfolioServiceClient } from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_portfolio_service_pb.client'
import BaseGrpcConsumer from '../../base/BaseGrpcConsumer.js'
import { PlatformServicesGrpcPortfolioTransformer } from '../transformers/index.js'
import type { RequestOptions } from '@injectivelabs/utils'
import type { PlatformServicesPortfolioBalanceParams } from '../types/index.js'

export class PortfolioGrpcApi extends BaseGrpcConsumer {
  protected module: string = 'platform-services'

  private get client() {
    return this.initClient(PortfolioServiceClient)
  }

  async fetchLive({ address }: { address: string }, options?: RequestOptions) {
    throwIfAborted(options?.signal)
    const request = PlatformServicesPortfolioPb.LiveRequest.create({ address })

    const response = await this.executeGrpcCall<
      PlatformServicesPortfolioPb.LiveRequest,
      PlatformServicesPortfolioPb.LiveResponse
    >(request, this.client.live.bind(this.client), options)

    return PlatformServicesGrpcPortfolioTransformer.grpcLiveToLive(response)
  }

  async fetchBalance(
    params: PlatformServicesPortfolioBalanceParams,
    options?: RequestOptions,
  ) {
    throwIfAborted(options?.signal)
    const { address, period } = params
    const request = PlatformServicesPortfolioPb.BalanceRequest.create({
      address,
      period,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesPortfolioPb.BalanceRequest,
      PlatformServicesPortfolioPb.BalanceResponse
    >(request, this.client.balance.bind(this.client), options)

    return PlatformServicesGrpcPortfolioTransformer.grpcBalanceToBalance(
      response,
    )
  }
}
