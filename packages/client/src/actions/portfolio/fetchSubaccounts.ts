import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { SUBACCOUNTS } from './portfolio-service.js'
import { callIndexer } from '../trading/callIndexer.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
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
  const { address } = parseUserInput(createRequestSchema(), request)
  const { subaccounts } = await callIndexer(
    context,
    SUBACCOUNTS,
    { accountAddress: address },
    options,
  )

  return subaccounts as readonly Hex[]
}
