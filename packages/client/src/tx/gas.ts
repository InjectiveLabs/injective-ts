import { QueryClient as AuthClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/query_pb.client'
import { ServiceClient as TxServiceClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb.client'
import { QueryClient as TxFeesClient } from '@injectivelabs/core-proto-ts-v2/generated/injective/txfees/v1beta1/query_pb.client'
import { ServiceClient as TendermintServiceClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb.client'
import { throwIfAborted } from './async.js'
import { decodeAccountAny } from '../encoding/tx.js'
import { executeGrpcRead } from '../transport/index.js'
import { invalid, GrpcTransportError } from '../errors/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type {
  TxFee,
  AccountInfo,
  RequestOptions,
  SimulateResult,
} from '../types/index.js'

export const FEE_DENOM = 'inj'
export const DEFAULT_GAS_LIMIT = 400_000n
export const DEFAULT_GAS_PRICE = 160_000_000n
export const DEFAULT_GAS_ADJUSTMENT = 1.2
export const DEFAULT_TIMEOUT_BLOCKS = 60n

/** Fractions that the chain sends as integers have this many decimals. */
const CHAIN_DECIMALS = 10n ** 18n

const ADJUSTMENT_SCALE = 1_000_000

const divideUp = (value: bigint, divisor: bigint): bigint =>
  (value + divisor - 1n) / divisor

export const adjustGas = (
  gasUsed: bigint,
  adjustment: number = DEFAULT_GAS_ADJUSTMENT,
): bigint => {
  if (!Number.isFinite(adjustment) || adjustment <= 0) {
    throw invalid('gas.adjustment', 'Expected a positive number')
  }

  return divideUp(
    gasUsed * BigInt(Math.round(adjustment * ADJUSTMENT_SCALE)),
    BigInt(ADJUSTMENT_SCALE),
  )
}

export const createFee = (
  gas: bigint,
  price: bigint,
  { payer, granter }: Pick<TxFee, 'payer' | 'granter'> = {},
): TxFee => ({
  gas,
  // The chain rejects coins with a zero amount.
  amount:
    gas * price > 0n
      ? [{ denom: FEE_DENOM, amount: (gas * price).toString() }]
      : [],
  ...(payer && { payer }),
  ...(granter && { granter }),
})

export const fetchAccountInfo = async (
  grpcTransport: RpcTransport,
  address: string,
  options?: RequestOptions,
): Promise<AccountInfo> => {
  const client = new AuthClient(grpcTransport)
  const { account } = await executeGrpcRead(
    (rpcOptions) => client.account({ address }, rpcOptions).response,
    options,
  )

  if (!account) {
    throw new GrpcTransportError(`account ${address} not found`, {
      code: 'NOT_FOUND',
    })
  }

  return decodeAccountAny(account)
}

export const fetchLatestBlockHeight = async (
  grpcTransport: RpcTransport,
  options?: RequestOptions,
): Promise<bigint> => {
  const client = new TendermintServiceClient(grpcTransport)
  const { block, sdkBlock } = await executeGrpcRead(
    (rpcOptions) => client.getLatestBlock({}, rpcOptions).response,
    options,
  )
  const height = sdkBlock?.header?.height ?? block?.header?.height

  if (height === undefined) {
    throw new GrpcTransportError('The node returned no latest block')
  }

  return height
}

export const fetchDynamicGasPrice = async (
  grpcTransport: RpcTransport,
  options: RequestOptions = {},
): Promise<bigint> => {
  try {
    const client = new TxFeesClient(grpcTransport)
    const { baseFee } = await executeGrpcRead(
      (rpcOptions) => client.getEipBaseFee({}, rpcOptions).response,
      options,
    )

    return (
      divideUp(BigInt(baseFee?.baseFee ?? 0), CHAIN_DECIMALS) ||
      DEFAULT_GAS_PRICE
    )
  } catch {
    throwIfAborted(options.signal)

    return DEFAULT_GAS_PRICE
  }
}

export const simulateTxBytes = async (
  grpcTransport: RpcTransport,
  txBytes: Uint8Array,
  options?: RequestOptions,
): Promise<SimulateResult> => {
  const client = new TxServiceClient(grpcTransport)
  const { gasInfo } = await executeGrpcRead(
    (rpcOptions) => client.simulate({ txBytes }, rpcOptions).response,
    options,
  )

  if (!gasInfo) {
    throw new GrpcTransportError('The simulation returned no gas usage')
  }

  return { gasUsed: gasInfo.gasUsed, gasWanted: gasInfo.gasWanted }
}
