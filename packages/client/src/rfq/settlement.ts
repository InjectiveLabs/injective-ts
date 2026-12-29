import * as v from 'valibot'
import { InjectiveRfqGwRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb.client'
import { readFromRfq } from './service.js'
import { validateInput } from '../extension/index.js'
import {
  isNotFound,
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { RfqRequestOptions } from './service.js'
import type { TransportContext } from '../types/index.js'

export type RfqSettlementStatus =
  | 'pending'
  | 'submitted'
  | 'completed'
  | 'failed'
  | 'expired'

export const RfqSettlementStatus = {
  /** Collects quotes, or is about to be sent. */
  pending: 'pending',
  /** Sent, but not final: it may fail and be sent again. */
  submitted: 'submitted',
  completed: 'completed',
  failed: 'failed',
  expired: 'expired',
} as const satisfies Record<RfqSettlementStatus, RfqSettlementStatus>

export type RfqSettlement = {
  readonly status: RfqSettlementStatus
  readonly rfqId?: bigint
  readonly txHash?: string
  /** Why it failed, or why it was not executed the last time. */
  readonly error?: string
}

export type FetchSettlementRequest = {
  /** The one of `experimental_tradeSigned`. */
  readonly clientId: string
}

export const createClientIdSchema = () => v.pipe(v.string(), v.uuid())

export const createSettlementRequestSchema = () =>
  v.object({ clientId: createClientIdSchema() })

const WIRE_STATUSES: Readonly<Record<string, RfqSettlementStatus>> = {
  pending: RfqSettlementStatus.pending,
  submitted: RfqSettlementStatus.submitted,
  completed: RfqSettlementStatus.completed,
  failed: RfqSettlementStatus.failed,
  expired: RfqSettlementStatus.expired,
  // The server stopped waiting, the executor didn't.
  timeout: RfqSettlementStatus.submitted,
}

type WireSettlement = {
  readonly status: string
  readonly rfqId: bigint
  readonly txHash: string
  readonly error: string
}

export const toSettlement = ({
  error,
  rfqId,
  status: wire,
  txHash,
}: WireSettlement): RfqSettlement => {
  const status = WIRE_STATUSES[wire]

  if (!status) {
    throw new UnexpectedResponseError(`Unknown settlement status: "${wire}"`)
  }

  return {
    status,
    ...(rfqId > 0n && { rfqId }),
    ...(txHash && { txHash }),
    ...(error && { error }),
  }
}

export type FetchSettlementError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSettlementError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Looks up what became of a signed request, e.g. after a reload. It is
 * `undefined` when the server doesn't know it, which is only final once the
 * request expired.
 *
 * Experimental: it can change in any release.
 *
 * @example
 * ```ts
 * const settlement = await experimental_fetchSettlement(client, { clientId })
 * ```
 *
 * @throws {@link FetchSettlementError}
 */
export const experimental_fetchSettlement = async (
  context: TransportContext,
  request: FetchSettlementRequest,
  options?: RfqRequestOptions,
): Promise<RfqSettlement | undefined> => {
  const { clientId } = validateInput(createSettlementRequestSchema(), request)

  try {
    const settlement = await readFromRfq(
      context,
      {
        endpoint: 'gateway',
        service: InjectiveRfqGwRPCClient,
        call: (service, rpcOptions) =>
          service.getSettlement({ id: clientId }, rpcOptions),
      },
      options,
    )

    return settlement.status === 'not_found'
      ? undefined
      : toSettlement(settlement)
  } catch (error) {
    if (isNotFound(error)) {
      return undefined
    }

    throw error
  }
}
