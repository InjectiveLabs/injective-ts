import { GeneralException } from '@injectivelabs/exceptions'
import * as GoogleProtobufAnyPbPb from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import * as CosmosStakingV1Beta1AuthzPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/authz_pb'
import { BaseAuthorization } from './Base.js'
import { toAminoJson } from '../../../../tx/amino/toAminoJson.js'
import type { Coin } from '@injectivelabs/ts-types'
import type { StakeAuthorizationType } from '../../types.js'

export declare namespace StakeAuthorization {
  export interface Params {
    authorizationType: StakeAuthorizationType
    /** Omit it to grant without a spend limit */
    maxTokens?: Coin
    /** Validators the grantee can use, mutually exclusive with `denyList` */
    allowList?: string[]
    /** Validators the grantee can not use, mutually exclusive with `allowList` */
    denyList?: string[]
  }

  export type Any = GoogleProtobufAnyPbPb.Any

  export type Proto = CosmosStakingV1Beta1AuthzPb.StakeAuthorization

  export type Amino = Object
}

/**
 * @category Contract Exec Arguments
 */
export default class StakeAuthorization extends BaseAuthorization<
  StakeAuthorization.Params,
  StakeAuthorization.Proto,
  StakeAuthorization.Amino
> {
  static fromJSON(params: StakeAuthorization.Params): StakeAuthorization {
    return new StakeAuthorization(params)
  }

  public toProto(): StakeAuthorization.Proto {
    const { params } = this

    return CosmosStakingV1Beta1AuthzPb.StakeAuthorization.create({
      maxTokens: params.maxTokens,
      validators: this.getValidators(),
      authorizationType: params.authorizationType,
    })
  }

  public toAny(): GoogleProtobufAnyPbPb.Any {
    return GoogleProtobufAnyPbPb.Any.create({
      typeUrl: '/cosmos.staking.v1beta1.StakeAuthorization',
      value: CosmosStakingV1Beta1AuthzPb.StakeAuthorization.toBinary(
        this.toProto(),
      ),
    })
  }

  public toAmino(): StakeAuthorization.Amino {
    return toAminoJson(
      CosmosStakingV1Beta1AuthzPb.StakeAuthorization,
      this.toProto(),
    )
  }

  public toWeb3(): StakeAuthorization.Amino {
    const { maxTokens, authorizationType } = this.params
    const validators = this.getValidators()

    return {
      '@type': '/cosmos.staking.v1beta1.StakeAuthorization',
      max_tokens: maxTokens
        ? { denom: maxTokens.denom, amount: maxTokens.amount }
        : null,
      ...(validators.oneofKind === 'allowList'
        ? { allow_list: validators.allowList }
        : { deny_list: validators.denyList }),
      authorization_type: `AUTHORIZATION_TYPE_${CosmosStakingV1Beta1AuthzPb.AuthorizationType[authorizationType]}`,
    }
  }

  private getValidators() {
    const { allowList = [], denyList = [] } = this.params

    // same rule as NewStakeAuthorization in the cosmos-sdk
    if (allowList.length > 0 === denyList.length > 0) {
      throw new GeneralException(
        new Error(
          'Either allowList or denyList must be provided, but not both',
        ),
      )
    }

    return allowList.length > 0
      ? { oneofKind: 'allowList' as const, allowList: { address: allowList } }
      : { oneofKind: 'denyList' as const, denyList: { address: denyList } }
  }
}
