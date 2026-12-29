import * as v from 'valibot'
import { SubaccountsListRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb'
import { InjectiveAccountsRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb.client'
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
import type {
  Hex,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type FetchSubaccountsRequest = {
  /** An `inj1` or `0x` address. */
  readonly address: string
}

const createRequestSchema = () => v.object({ address: createAddressSchema() })

export type FetchSubaccountsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError

export const FetchSubaccountsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
)

/**
 * Fetches the ids of the subaccounts that an account has used.
 *
 * @example
 * ```ts
 * const subaccountIds = await fetchSubaccounts(client, { address: 'inj1...' })
 * ```
 *
 * @throws {@link FetchSubaccountsError}
 */
export const fetchSubaccounts = async (
  context: TransportContext,
  request: FetchSubaccountsRequest,
  options?: RequestOptions,
): Promise<readonly Hex[]> => {
  const { address } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveAccountsRPCClient(internals.transports.indexer)
  const message = SubaccountsListRequest.create({ accountAddress: address })
  const { subaccounts } = await executeGrpcRead(
    (rpcOptions) => client.subaccountsList(message, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return subaccounts as readonly Hex[]
}
