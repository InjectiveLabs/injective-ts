import { mockFactory } from '@injectivelabs/utils/test-utils'
import * as GoogleProtobufAnyPb from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import * as CosmosAuthzV1Beta1AuthzPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import * as CosmosStakingV1Beta1AuthzPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/authz_pb'
import { ChainGrpcAuthZTransformer } from './ChainGrpcAuthZTransformer.js'

const { injectiveAddress, injectiveAddress2, validatorAddress } = mockFactory

const expiration = { seconds: 1800000000n, nanos: 0 }

const stakeAuthorization =
  CosmosStakingV1Beta1AuthzPb.StakeAuthorization.create({
    maxTokens: { denom: 'inj', amount: '1000' },
    validators: {
      oneofKind: 'allowList',
      allowList: { address: [validatorAddress] },
    },
    authorizationType: CosmosStakingV1Beta1AuthzPb.AuthorizationType.DELEGATE,
  })

const genericAuthorization =
  CosmosAuthzV1Beta1AuthzPb.GenericAuthorization.create({
    msg: '/cosmos.bank.v1beta1.MsgSend',
  })

const cases = [
  {
    name: 'StakeAuthorization',
    any: GoogleProtobufAnyPb.Any.create({
      typeUrl: '/cosmos.staking.v1beta1.StakeAuthorization',
      value:
        CosmosStakingV1Beta1AuthzPb.StakeAuthorization.toBinary(
          stakeAuthorization,
        ),
    }),
    authorization: stakeAuthorization,
    authorizationType: '/cosmos.staking.v1beta1.StakeAuthorization',
  },
  {
    name: 'GenericAuthorization',
    any: GoogleProtobufAnyPb.Any.create({
      typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization',
      value:
        CosmosAuthzV1Beta1AuthzPb.GenericAuthorization.toBinary(
          genericAuthorization,
        ),
    }),
    authorization: genericAuthorization,
    authorizationType: '/cosmos.authz.v1beta1.GenericAuthorization',
  },
  {
    name: 'an authorization it can not decode',
    any: GoogleProtobufAnyPb.Any.create({
      typeUrl: '/injective.wasmx.v1.ContractExecutionCompatAuthorization',
    }),
    authorization: undefined,
    authorizationType:
      '/injective.wasmx.v1.ContractExecutionCompatAuthorization',
  },
  {
    name: 'a missing authorization',
    any: undefined,
    authorization: undefined,
    authorizationType: '',
  },
]

describe('ChainGrpcAuthZTransformer', () => {
  it.each(cases)(
    'grpcGrantToGrant maps $name',
    ({ any, authorization, authorizationType }) => {
      expect(
        ChainGrpcAuthZTransformer.grpcGrantToGrant(
          CosmosAuthzV1Beta1AuthzPb.Grant.create({
            authorization: any,
            expiration,
          }),
        ),
      ).toEqual({ authorization, authorizationType, expiration: 1800000000 })
    },
  )

  it.each(cases)(
    'grpcGrantAuthorizationToGrantAuthorization maps $name',
    ({ any, authorization, authorizationType }) => {
      expect(
        ChainGrpcAuthZTransformer.grpcGrantAuthorizationToGrantAuthorization(
          CosmosAuthzV1Beta1AuthzPb.GrantAuthorization.create({
            granter: injectiveAddress,
            grantee: injectiveAddress2,
            authorization: any,
            expiration,
          }),
        ),
      ).toEqual({
        granter: injectiveAddress,
        grantee: injectiveAddress2,
        authorization,
        authorizationType,
        expiration: 1800000000,
      })
    },
  )
})
