import * as CosmosStakingV1Beta1AuthzPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/authz_pb'

export const GrantAuthorizationType = {
  GenericAuthorization: 'GenericAuthorization',
  ContractExecutionAuthorization: 'ContractExecutionAuthorization',
} as const

export type GrantAuthorizationType =
  (typeof GrantAuthorizationType)[keyof typeof GrantAuthorizationType]

export const StakeAuthorizationType =
  CosmosStakingV1Beta1AuthzPb.AuthorizationType

export type StakeAuthorizationType =
  CosmosStakingV1Beta1AuthzPb.AuthorizationType
