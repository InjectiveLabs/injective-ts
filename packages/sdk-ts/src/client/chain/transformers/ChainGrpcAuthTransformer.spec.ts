import * as GoogleProtobufAnyPb from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import * as InjectiveTypesV1Beta1AccountPb from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import { hexToUint8Array } from '../../../utils/encoding.js'
import { ChainGrpcAuthTransformer } from './ChainGrpcAuthTransformer.js'

const ethAccountToAny = (codeHash: Uint8Array) =>
  GoogleProtobufAnyPb.Any.create({
    typeUrl: '/injective.types.v1beta1.EthAccount',
    value: InjectiveTypesV1Beta1AccountPb.EthAccount.toBinary(
      InjectiveTypesV1Beta1AccountPb.EthAccount.create({
        baseAccount: {
          address: 'inj1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqe2hm49',
          accountNumber: 22594n,
          sequence: 0n,
        },
        codeHash,
      }),
    ),
  })

describe('ChainGrpcAuthTransformer', () => {
  test('grpcAccountToAccount returns codeHash as base64 like the REST api', () => {
    // keccak256 of empty code, what every account without a contract has
    const emptyCodeHash = hexToUint8Array(
      'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
    )

    const account = ChainGrpcAuthTransformer.grpcAccountToAccount(
      ethAccountToAny(emptyCodeHash),
    )

    expect(account.codeHash).toBe(
      'xdJGAYb3IzySfn2y3McDwOUAtlPKgic7e/rYBF2FpHA=',
    )
  })

  test('grpcAccountToAccount keeps an unset codeHash empty', () => {
    const account = ChainGrpcAuthTransformer.grpcAccountToAccount(
      ethAccountToAny(new Uint8Array()),
    )

    expect(account.codeHash).toBe('')
  })
})
