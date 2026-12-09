import type * as InjectiveOracleRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_oracle_rpc_pb'

export type GrpcOracle = InjectiveOracleRpcPb.Oracle

export type GrpcOraclePriceV2 = InjectiveOracleRpcPb.PriceV2Result

export interface Oracle extends GrpcOracle {
  //
}

export interface OraclePriceV2Filter {
  baseSymbol: string
  quoteSymbol: string
  oracleType: string
  oracleScaleFactor: number
}

export interface OraclePriceV2 extends GrpcOraclePriceV2 {
  //
}

export interface OracleListParams {
  symbol?: string
  /** Indexer oracle type as a lowercase string, e.g. 'pythpro', 'sedafast', 'provider'. This is not the chain OracleType enum. */
  oracleType?: string
  /** Max 200: larger values are clamped, because the indexer falls back to 20 above 200. */
  perPage?: number
  token?: string
}

export interface OracleListResponse {
  oracles: Oracle[]
  next: string[]
}
