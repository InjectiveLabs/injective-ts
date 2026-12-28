import { EIP712Version } from '@injectivelabs/ts-types'
import { mockFactory, prepareEip712 } from '@injectivelabs/utils/test-utils'
import * as CosmosStakingV1Beta1AuthzPb from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/authz_pb'
import { StakeAuthorizationType } from '../types.js'
import { getEip712TypedDataV2 } from '../../../tx/eip712/eip712.js'
import MsgGrantWithAuthorization from './MsgGrantWithAuthorization.js'
import StakeAuthorization from './authorizations/StakeAuthorization.js'
import GenericAuthorization from './authorizations/GenericAuthorization.js'
import ContractExecutionAuthorization from './authorizations/ContractExecutionAuthorization.js'
import { IndexerGrpcWeb3GwApi } from './../../../../client/indexer/grpc/IndexerGrpcWeb3GwApi.js'
import ContractExecutionCompatAuthorization from './authorizations/ContractExecutionCompatAuthorization.js'

const {
  injectiveAddress,
  injectiveAddress2,
  validatorAddress,
  validatorAddress2,
} = mockFactory

describe('MsgGrantWithAuthorization', () => {
  describe('GenericAuthorization', () => {
    const params: MsgGrantWithAuthorization['params'] = {
      grantee: injectiveAddress,
      granter: injectiveAddress2,
      authorization: GenericAuthorization.fromJSON({
        messageTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
      }),
      expiration: 1800000000,
    }

    const any = params.authorization.toAny()
    const protoType = '/cosmos.authz.v1beta1.MsgGrant'
    const protoTypeShort = 'cosmos-sdk/MsgGrant'
    const protoParamsGenericAuthorization = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: {
          typeUrl: any.typeUrl,
          value: new Uint8Array(Buffer.from(any.value)),
        },
        expiration: new Date(params.expiration! * 1000),
      },
    }

    const protoParamsGenericAuthorizationAmino = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: params.authorization.toAmino(),
        expiration: new Date(params.expiration! * 1000)
          .toISOString()
          .replace('.000Z', 'Z'),
      },
    }
    const message = MsgGrantWithAuthorization.fromJSON(params)

    it('generates proper proto', () => {
      const proto = message.toProto()

      expect(proto).toEqual(
        expect.objectContaining({
          grantee: protoParamsGenericAuthorization.grantee,
          granter: protoParamsGenericAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper data', () => {
      const data = message.toData()

      expect(data).toEqual(
        expect.objectContaining({
          '@type': protoType,
          grantee: protoParamsGenericAuthorization.grantee,
          granter: protoParamsGenericAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper amino', () => {
      const amino = message.toAmino()

      expect(amino).toStrictEqual({
        type: protoTypeShort,
        value: protoParamsGenericAuthorizationAmino,
      })
    })

    describe('generates proper EIP712 compared to the Web3Gw (chain)', () => {
      const { endpoints, eip712Args, prepareEip712Request } = prepareEip712({
        messages: message,
      })

      test('EIP712 v1', async () => {
        expect(() => message.toEip712()).toThrow(
          'EIP712_v1 is not supported for MsgGrantWithAuthorization. Please use EIP712_v2',
        )
      })

      test('EIP712 v2', async () => {
        const eip712TypedData = getEip712TypedDataV2(eip712Args)

        const txResponse = await new IndexerGrpcWeb3GwApi(
          endpoints.indexer,
        ).prepareEip712Request({
          ...prepareEip712Request,
          eip712Version: EIP712Version.V2,
        })

        expect(eip712TypedData).toStrictEqual(JSON.parse(txResponse.data))
      })
    })
  })

  describe('ContractExecutionAuthorization', () => {
    const params: MsgGrantWithAuthorization['params'] = {
      grantee: injectiveAddress,
      granter: injectiveAddress2,
      authorization: ContractExecutionAuthorization.fromJSON({
        contract: injectiveAddress,
        limit: {
          maxCalls: 100,
        },
        filter: {
          acceptedMessagesKeys: ['set_routes'],
        },
      }),
      expiration: 1800000000,
    }

    const any = params.authorization.toAny()
    const protoType = '/cosmos.authz.v1beta1.MsgGrant'
    const protoTypeShort = 'cosmos-sdk/MsgGrant'
    const protoParamsContractExecutionAuthorization = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: {
          typeUrl: any.typeUrl,
          value: new Uint8Array(Buffer.from(any.value)),
        },
        expiration: new Date(params.expiration! * 1000),
      },
    }

    const protoParamsContractExecutionAuthorizationAmino = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: params.authorization.toAmino(),
        expiration: new Date(params.expiration! * 1000)
          .toISOString()
          .replace('.000Z', 'Z'),
      },
    }
    const message = MsgGrantWithAuthorization.fromJSON(params)

    it('generates proper proto', () => {
      const proto = message.toProto()

      expect(proto).toEqual(
        expect.objectContaining({
          grantee: protoParamsContractExecutionAuthorization.grantee,
          granter: protoParamsContractExecutionAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper data', () => {
      const data = message.toData()

      expect(data).toEqual(
        expect.objectContaining({
          '@type': protoType,
          grantee: protoParamsContractExecutionAuthorization.grantee,
          granter: protoParamsContractExecutionAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper amino', () => {
      const amino = message.toAmino()

      expect(amino).toStrictEqual({
        type: protoTypeShort,
        value: protoParamsContractExecutionAuthorizationAmino,
      })
    })

    describe('generates proper EIP712 compared to the Web3Gw (chain)', () => {
      const { endpoints, eip712Args, prepareEip712Request } = prepareEip712({
        messages: message,
      })

      test('EIP712 v1', async () => {
        expect(() => message.toEip712()).toThrow(
          'EIP712_v1 is not supported for MsgGrantWithAuthorization. Please use EIP712_v2',
        )
      })

      test('EIP712 v2', async () => {
        const eip712TypedData = getEip712TypedDataV2(eip712Args)

        const txResponse = await new IndexerGrpcWeb3GwApi(
          endpoints.indexer,
        ).prepareEip712Request({
          ...prepareEip712Request,
          eip712Version: EIP712Version.V2,
        })

        expect(eip712TypedData).toStrictEqual(JSON.parse(txResponse.data))
      })
    })
  })

  describe('ContractExecutionCompatAuthorization', () => {
    const params: MsgGrantWithAuthorization['params'] = {
      grantee: injectiveAddress,
      granter: injectiveAddress2,
      authorization: ContractExecutionCompatAuthorization.fromJSON({
        contract: injectiveAddress,
        limit: {
          maxCalls: 100,
        },
        filter: {
          acceptedMessagesKeys: ['set_routes'],
        },
      }),
      expiration: 1800000000,
    }

    const any = params.authorization.toAny()
    const protoType = '/cosmos.authz.v1beta1.MsgGrant'
    const protoTypeShort = 'cosmos-sdk/MsgGrant'
    const protoParamsContractExecutionAuthorization = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: {
          typeUrl: any.typeUrl,
          value: new Uint8Array(Buffer.from(any.value)),
        },
        expiration: new Date(params.expiration! * 1000),
      },
    }

    const protoParamsContractExecutionAuthorizationAmino = {
      grantee: params.grantee,
      granter: params.granter,
      grant: {
        authorization: params.authorization.toAmino(),
        expiration: new Date(params.expiration! * 1000)
          .toISOString()
          .replace('.000Z', 'Z'),
      },
    }
    const message = MsgGrantWithAuthorization.fromJSON(params)

    it('generates proper proto', () => {
      const proto = message.toProto()

      expect(proto).toEqual(
        expect.objectContaining({
          grantee: protoParamsContractExecutionAuthorization.grantee,
          granter: protoParamsContractExecutionAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper data', () => {
      const data = message.toData()

      expect(data).toEqual(
        expect.objectContaining({
          '@type': protoType,
          grantee: protoParamsContractExecutionAuthorization.grantee,
          granter: protoParamsContractExecutionAuthorization.granter,
          grant: expect.objectContaining({
            authorization: expect.objectContaining({
              typeUrl: any.typeUrl,
              value: expect.any(Uint8Array),
            }),
            expiration: expect.objectContaining({
              nanos: 0,
              seconds: expect.any(BigInt),
            }),
          }),
        }),
      )
    })

    it('generates proper amino', () => {
      const amino = message.toAmino()

      expect(amino).toStrictEqual({
        type: protoTypeShort,
        value: protoParamsContractExecutionAuthorizationAmino,
      })
    })

    describe('generates proper EIP712 compared to the Web3Gw (chain)', () => {
      const { endpoints, eip712Args, prepareEip712Request } = prepareEip712({
        messages: message,
      })

      test('EIP712 v1', async () => {
        expect(() => message.toEip712()).toThrow(
          'EIP712_v1 is not supported for MsgGrantWithAuthorization. Please use EIP712_v2',
        )
      })

      test('EIP712 v2', async () => {
        const eip712TypedData = getEip712TypedDataV2(eip712Args)

        const txResponse = await new IndexerGrpcWeb3GwApi(
          endpoints.indexer,
        ).prepareEip712Request({
          ...prepareEip712Request,
          eip712Version: EIP712Version.V2,
        })

        expect(eip712TypedData).toStrictEqual(JSON.parse(txResponse.data))
      })
    })
  })

  describe('StakeAuthorization', () => {
    const maxTokens = { denom: 'inj', amount: '1000000000000000000' }

    const cases = [
      {
        name: 'allow list with a spend limit',
        authorization: StakeAuthorization.fromJSON({
          maxTokens,
          allowList: [validatorAddress, validatorAddress2],
          authorizationType: StakeAuthorizationType.DELEGATE,
        }),
        proto: {
          maxTokens,
          validators: {
            oneofKind: 'allowList',
            allowList: { address: [validatorAddress, validatorAddress2] },
          },
          authorizationType: 1,
        },
        amino: {
          max_tokens: maxTokens,
          Validators: {
            type: 'cosmos-sdk/StakeAuthorization/AllowList',
            value: {
              allow_list: { address: [validatorAddress, validatorAddress2] },
            },
          },
          authorization_type: 1,
        },
      },
      {
        name: 'deny list without a spend limit',
        authorization: StakeAuthorization.fromJSON({
          denyList: [validatorAddress],
          authorizationType: StakeAuthorizationType.REDELEGATE,
        }),
        proto: {
          validators: {
            oneofKind: 'denyList',
            denyList: { address: [validatorAddress] },
          },
          authorizationType: 3,
        },
        amino: {
          Validators: {
            type: 'cosmos-sdk/StakeAuthorization/DenyList',
            value: { deny_list: { address: [validatorAddress] } },
          },
          authorization_type: 3,
        },
      },
    ]

    describe.each(cases)('$name', ({ authorization, proto, amino }) => {
      const message = MsgGrantWithAuthorization.fromJSON({
        authorization,
        grantee: injectiveAddress,
        granter: injectiveAddress2,
        expiration: 1800000000,
      })

      it('generates proper proto', () => {
        const any = message.toProto().grant!.authorization!

        expect(any.typeUrl).toBe('/cosmos.staking.v1beta1.StakeAuthorization')
        expect(
          CosmosStakingV1Beta1AuthzPb.StakeAuthorization.fromBinary(any.value),
        ).toEqual(proto)
      })

      it('generates proper amino', () => {
        expect(message.toAmino()).toStrictEqual({
          type: 'cosmos-sdk/MsgGrant',
          value: {
            grantee: injectiveAddress,
            granter: injectiveAddress2,
            grant: {
              authorization: {
                type: 'cosmos-sdk/StakeAuthorization',
                value: amino,
              },
              expiration: '2027-01-15T08:00:00Z',
            },
          },
        })
      })

      test('EIP712 v2 matches the Web3Gw (chain)', async () => {
        const { endpoints, eip712Args, prepareEip712Request } = prepareEip712({
          messages: message,
        })

        const txResponse = await new IndexerGrpcWeb3GwApi(
          endpoints.indexer,
        ).prepareEip712Request({
          ...prepareEip712Request,
          eip712Version: EIP712Version.V2,
        })

        expect(getEip712TypedDataV2(eip712Args)).toStrictEqual(
          JSON.parse(txResponse.data),
        )
      })
    })

    it.each([
      ['both lists', { allowList: ['a'], denyList: ['b'] }],
      ['no list', {}],
      ['empty lists', { allowList: [], denyList: [] }],
    ])('rejects %s', (_, lists) => {
      const authorization = StakeAuthorization.fromJSON({
        ...lists,
        authorizationType: StakeAuthorizationType.DELEGATE,
      })

      expect(() => authorization.toAny()).toThrow(
        'Either allowList or denyList must be provided, but not both',
      )
    })
  })
})
