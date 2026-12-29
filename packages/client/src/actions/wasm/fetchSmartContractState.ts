import * as v from 'valibot'
import { utf8ToBytes } from '@noble/hashes/utils'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/query_pb.client'
import { createJsonTextSchema } from './schemas.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchSmartContractStateRequest = {
  /** An `inj1` or `0x` address. */
  readonly contract: string
  /**
   * What to ask, e.g. `{ config: {} }`, or its encoded JSON. A `bigint` in it
   * becomes a string.
   */
  readonly query: object | Uint8Array
}

const createRequestSchema = () =>
  v.object({
    contract: createAddressSchema(),
    query: v.union(
      [
        v.instance(Uint8Array),
        v.pipe(createJsonTextSchema(), v.transform(utf8ToBytes)),
      ],
      'Expected an object that JSON can represent, or a Uint8Array',
    ),
  })

export type FetchSmartContractStateError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSmartContractStateError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

const parseJson = (data: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
  } catch (error) {
    throw new UnexpectedResponseError('The contract did not answer with JSON', {
      cause: error,
    })
  }
}

/**
 * Queries a contract. The type of the answer is up to the caller: it is parsed
 * from JSON but not checked against `T`. An answer that is not JSON is an
 * `UnexpectedResponseError`.
 *
 * @example
 * ```ts
 * const { balance } = await fetchSmartContractState<{
 *   balance: string
 * }>(client, {
 *   contract: 'inj1...',
 *   query: { balance: { address: 'inj1...' } },
 * })
 * ```
 *
 * @throws {@link FetchSmartContractStateError}
 */
export const fetchSmartContractState = async <T = unknown>(
  context: TransportContext,
  request: FetchSmartContractStateRequest,
  options?: RequestOptions,
): Promise<T> => {
  const { query, contract } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new QueryClient(internals.transports.grpc)
  const { data } = await executeGrpcRead(
    (rpcOptions) =>
      client.smartContractState(
        { address: contract, queryData: query },
        rpcOptions,
      ).response,
    resolveReadOptions(internals, options),
  )

  return parseJson(data) as T
}
