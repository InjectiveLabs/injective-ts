import * as v from 'valibot'
import { SubaccountBalancesListRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb'
import { InjectiveAccountsRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb.client'
import { createDenomSchema } from '../schemas.js'
import { toSubaccountBalance } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SubaccountBalance } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchSubaccountBalancesRequest = {
  readonly subaccountId: string
  /** Every denom when omitted. */
  readonly denom?: string
}

const createRequestSchema = () =>
  v.object({
    denom: v.optional(createDenomSchema()),
    subaccountId: createSubaccountIdSchema(),
  })

export type FetchSubaccountBalancesError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSubaccountBalancesError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches the balances of a subaccount, in base units. They are strings,
 * because a trading balance can have a fraction of a base unit.
 *
 * @example
 * ```ts
 * const [balance] = await fetchSubaccountBalances(client, {
 *   subaccountId: '0x...',
 *   denom: 'inj',
 * })
 * ```
 *
 * @throws {@link FetchSubaccountBalancesError}
 */
export const fetchSubaccountBalances = async (
  context: TransportContext,
  request: FetchSubaccountBalancesRequest,
  options?: RequestOptions,
): Promise<readonly SubaccountBalance[]> => {
  const { denom, subaccountId } = parseUserInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveAccountsRPCClient(internals.transports.indexer)
  const message = SubaccountBalancesListRequest.create({
    subaccountId,
    denoms: denom === undefined ? [] : [denom],
  })
  const { balances } = await executeGrpcRead(
    (rpcOptions) => client.subaccountBalancesList(message, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return balances.map(toSubaccountBalance)
}
