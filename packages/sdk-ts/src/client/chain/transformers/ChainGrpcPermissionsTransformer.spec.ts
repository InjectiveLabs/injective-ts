import * as InjectivePermissionsV1Beta1QueryPb from '@injectivelabs/core-proto-ts-v2/generated/injective/permissions/v1beta1/query_pb'
import * as InjectivePermissionsV1Beta1ParamsPb from '@injectivelabs/core-proto-ts-v2/generated/injective/permissions/v1beta1/params_pb'
import * as InjectivePermissionsV1Beta1PermissionsPb from '@injectivelabs/core-proto-ts-v2/generated/injective/permissions/v1beta1/permissions_pb'
import { ChainGrpcPermissionsTransformer } from './ChainGrpcPermissionsTransformer.js'

describe('ChainGrpcPermissionsTransformer.moduleParamsResponseToModuleParams', () => {
  it('maps both gas params (ownerBlacklistQueryMaxGas is new in chain v1.21)', () => {
    expect(
      ChainGrpcPermissionsTransformer.moduleParamsResponseToModuleParams(
        InjectivePermissionsV1Beta1QueryPb.QueryParamsResponse.create({
          params: InjectivePermissionsV1Beta1ParamsPb.Params.create({
            contractHookMaxGas: 50000n,
            ownerBlacklistQueryMaxGas: 200000n,
          }),
        }),
      ),
    ).toStrictEqual({
      wasmHookQueryMaxGas: '50000',
      ownerBlacklistQueryMaxGas: '200000',
    })
  })

  it('throws when the response has no params', () => {
    expect(() =>
      ChainGrpcPermissionsTransformer.moduleParamsResponseToModuleParams(
        InjectivePermissionsV1Beta1QueryPb.QueryParamsResponse.create(),
      ),
    ).toThrow('Params not found in response')
  })
})

describe('ChainGrpcPermissionsTransformer.namespacesResponseToNamespaces', () => {
  it('returns every namespace from the response', () => {
    const namespaces = ['factory/inj1a/one', 'factory/inj1b/two'].map((denom) =>
      InjectivePermissionsV1Beta1PermissionsPb.Namespace.create({
        denom,
        rolePermissions: [{ name: 'EVERYONE', roleId: 0, permissions: 10 }],
        actorRoles: [{ actor: 'inj1a', roles: ['admin'] }],
      }),
    )

    expect(
      ChainGrpcPermissionsTransformer.namespacesResponseToNamespaces(
        InjectivePermissionsV1Beta1QueryPb.QueryNamespacesResponse.create({
          namespaces,
        }),
      ),
    ).toStrictEqual(
      namespaces.map(ChainGrpcPermissionsTransformer.grpcNamespaceToNamespace),
    )
  })
})
