import { throwIfAborted } from '@injectivelabs/utils'
import * as PlatformServicesCampaignPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_injone_campaign_service_pb'
import { InjoneCampaignServiceClient } from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_injone_campaign_service_pb.client'
import BaseGrpcConsumer from '../../base/BaseGrpcConsumer.js'
import { PlatformServicesGrpcInjoneCampaignTransformer } from '../transformers/index.js'
import type { RequestOptions } from '@injectivelabs/utils'

export class InjoneCampaignGrpcApi extends BaseGrpcConsumer {
  protected module: string = 'platform-services'

  private get client() {
    return this.initClient(InjoneCampaignServiceClient)
  }

  async fetchCampaignStatus(accountAddress: string, options?: RequestOptions) {
    throwIfAborted(options?.signal)
    const request = PlatformServicesCampaignPb.GetCampaignStatusRequest.create({
      accountAddress,
    })

    const response = await this.executeGrpcCall<
      PlatformServicesCampaignPb.GetCampaignStatusRequest,
      PlatformServicesCampaignPb.GetCampaignStatusResponse
    >(request, this.client.getCampaignStatus.bind(this.client), options)

    return PlatformServicesGrpcInjoneCampaignTransformer.grpcCampaignStatusToCampaignStatus(
      response,
    )
  }
}
