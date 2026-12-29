import * as v from 'valibot'
import { AccountPortfolioRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb'
import { InjectivePortfolioRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb.client'
import { toAccountPortfolio } from './normalize.js'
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

/** The server answers `UNKNOWN` for an account that never had anything. */
const isUnknownAccount = (error: unknown): boolean =>
  error instanceof GrpcTransportError &&
  error.code === 'UNKNOWN' &&
  error.status === undefined &&
  error.message.includes('account address not found')

/**
 * Fetches everything an account has: its bank balance, the balances of its
 * subaccounts and its derivative positions. All of them are empty for an account
 * that was never used.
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
  const { address } = validateInput(createRequestSchema(), request)
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectivePortfolioRPCClient(internals.transports.indexer)
  const message = AccountPortfolioRequest.create({ accountAddress: address })

  try {
    const { portfolio } = await executeGrpcRead(
      (rpcOptions) => client.accountPortfolio(message, rpcOptions).response,
      resolveReadOptions(internals, options),
    )

    return toAccountPortfolio(address, portfolio)
  } catch (error) {
    if (isUnknownAccount(error)) {
      return toAccountPortfolio(address, undefined)
    }

    throw error
  }
}
