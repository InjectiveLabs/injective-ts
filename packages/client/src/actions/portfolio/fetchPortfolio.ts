import * as v from 'valibot'
import { toAccountPortfolio } from './normalize.js'
import { createAddressSchema } from '../schemas.js'
import { callIndexer } from '../trading/callIndexer.js'
import { ACCOUNT_PORTFOLIO } from './portfolio-service.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { AccountPortfolio } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchPortfolioRequest = {
  /** An `inj1` or `0x` address. */
  readonly address: string
}

const createRequestSchema = () => v.object({ address: createAddressSchema() })

export type FetchPortfolioError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchPortfolioError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches everything an account has: its bank balance, the balances of its
 * subaccounts and its derivative positions.
 *
 * @example
 * ```ts
 * const { bankBalances, positions } = await fetchPortfolio(client, {
 *   address: 'inj1...',
 * })
 * ```
 *
 * @throws {@link FetchPortfolioError}
 */
export const fetchPortfolio = async (
  context: TransportContext,
  request: FetchPortfolioRequest,
  options?: RequestOptions,
): Promise<AccountPortfolio> => {
  const { address } = parseUserInput(createRequestSchema(), request)
  const { portfolio } = await callIndexer(
    context,
    ACCOUNT_PORTFOLIO,
    { accountAddress: address },
    options,
  )

  return toAccountPortfolio(address, portfolio)
}
