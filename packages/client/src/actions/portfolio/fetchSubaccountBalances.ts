import * as v from 'valibot'
import { createDenomSchema } from '../schemas.js'
import { toSubaccountBalance } from './normalize.js'
import { callIndexer } from '../trading/callIndexer.js'
import { SUBACCOUNT_BALANCES } from './portfolio-service.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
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
  const { balances } = await callIndexer(
    context,
    SUBACCOUNT_BALANCES,
    { subaccountId, denoms: denom === undefined ? [] : [denom] },
    options,
  )

  return balances.map(toSubaccountBalance)
}
