import * as v from 'valibot'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/query_pb.client'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
} from '../../errors/index.js'
import type { ContractInfo } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchContractInfoRequest = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
}

const createRequestSchema = () =>
  v.object({
    contract: createAddressSchema(),
  })

export type FetchContractInfoError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError

export const FetchContractInfoError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
)

/**
 * Fetches the code, creator, admin and label of a contract.
 *
 * @example
 * ```ts
 * const { codeId, admin } = await fetchContractInfo(client, {
 *   contract: 'inj1...',
 * })
 * ```
 *
 * @throws {@link FetchContractInfoError}
 */
export const fetchContractInfo = async (
  context: TransportContext,
  request: FetchContractInfoRequest,
  options?: RequestOptions,
): Promise<ContractInfo> => {
  const { contract } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { contractInfo } = await executeGrpcRead(
    (rpcOptions) =>
      client.contractInfo({ address: contract }, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  if (!contractInfo) {
    throw new GrpcTransportError(`The contract ${contract} does not exist`, {
      code: 'NOT_FOUND',
    })
  }

  const { admin, label, codeId, created, creator, ibcPortId } = contractInfo

  return {
    address: contract,
    codeId,
    creator,
    admin,
    label,
    ...(created && {
      created: { blockHeight: created.blockHeight, txIndex: created.txIndex },
    }),
    ibcPortId,
  }
}
