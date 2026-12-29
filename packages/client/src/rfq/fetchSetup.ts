import * as v from 'valibot'
import { planSetup, resolveSetupRequest } from './setup.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { SetupRequest } from './setup.js'
import type { RfqSetupItem } from './setupTypes.js'
import type { RfqRequestOptions } from './service.js'
import type { TransportContext } from '../types/index.js'

export type FetchSetupRequest = SetupRequest & {
  /** An `inj1` or `0x` address. */
  readonly trader: string
}

export type RfqSetup = {
  /** Everything works now. Something may still end soon, see `missing`. */
  readonly isReady: boolean
  /** What to grant, including what ends soon. */
  readonly missing: readonly RfqSetupItem[]
  /**
   * When the first of them ends. Absent while it is not ready, or when none of
   * them ends.
   */
  readonly expiresAt?: Date
}

const createTraderSchema = () => v.object({ trader: createAddressSchema() })

export type FetchSetupError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSetupError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Tells what an account still has to grant before it can use the features. With
 * a `sessionAddress`, that includes what the session needs to sign for it.
 *
 * What the session may send is not part of it: pass `rfqSessionGrants` to
 * `autosign`.
 *
 * @example
 * ```ts
 * const { isReady } = await fetchSetup(client, {
 *   trader: 'inj1...',
 *   features: ['trade', 'tpSl'],
 * })
 * ```
 *
 * @throws {@link FetchSetupError}
 */
export const fetchSetup = async (
  context: TransportContext,
  request: FetchSetupRequest,
  options?: RfqRequestOptions,
): Promise<RfqSetup> => {
  const { trader } = validateInput(createTraderSchema(), request)
  const setup = resolveSetupRequest(request)
  const { missing, expiresAt } = await planSetup(
    context,
    { ...setup, trader },
    options,
  )
  const isReady = missing.every(({ reason }) => reason === 'expiring')

  return {
    missing,
    isReady,
    ...(isReady && expiresAt && { expiresAt }),
  }
}
