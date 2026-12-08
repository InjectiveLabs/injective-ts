import { it, expect, describe } from 'vitest'
import * as InjectiveInsuranceRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_insurance_rpc_pb'
import { OracleTypeMap } from '../../../types/light.js'
import { IndexerGrpcInsuranceFundTransformer } from './IndexerGrpcInsuranceFundTransformer.js'

describe('IndexerGrpcInsuranceFundTransformer', () => {
  it.each([
    ['pyth', OracleTypeMap.Pyth],
    ['pythpro', OracleTypeMap.PythPro],
    ['provider', OracleTypeMap.Provider],
    ['bandibc', OracleTypeMap.BandIBC],
    ['chainlinkdatastreams', OracleTypeMap.ChainlinkDataStreams],
    ['9', OracleTypeMap.Pyth],
  ])('maps indexer oracleType %j to the enum value', (raw, expected) => {
    const fund = InjectiveInsuranceRpcPb.InsuranceFund.create({
      marketTicker: 'EDU/USDC PERP',
      oracleType: raw,
    })

    expect(
      IndexerGrpcInsuranceFundTransformer.grpcInsuranceFundToInsuranceFund(fund)
        .oracleType,
    ).toBe(expected)
  })
})
