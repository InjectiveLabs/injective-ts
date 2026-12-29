import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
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
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchRawContractStateRequest = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
  /** The storage key. A `string` is encoded as UTF-8. */
  readonly key: string | Uint8Array
}

const createRequestSchema = () =>
  v.object({
    contract: createAddressSchema(),
    key: v.union(
      [v.instance(Uint8Array), v.pipe(v.string(), v.transform(utf8ToBytes))],
      'Expected a string or a Uint8Array',
    ),
  })

export type FetchRawContractStateError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError

export const FetchRawContractStateError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
)

/**
 * Reads a key of the storage of a contract. It is empty when the contract has
 * nothing there.
 *
 * @example
 * ```ts
 * const bytes = await fetchRawContractState(client, {
 *   contract: 'inj1...',
 *   key: 'contract_info',
 * })
 * ```
 *
 * @throws {@link FetchRawContractStateError}
 */
export const fetchRawContractState = async (
  context: TransportContext,
  request: FetchRawContractStateRequest,
  options?: RequestOptions,
): Promise<Uint8Array> => {
  const { key, contract } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { data } = await executeGrpcRead(
    (rpcOptions) =>
      client.rawContractState({ address: contract, queryData: key }, rpcOptions)
        .response,
    resolveReadOptions(internals, options),
  )

  return data
}
