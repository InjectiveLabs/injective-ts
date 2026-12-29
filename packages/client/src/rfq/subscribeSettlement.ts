import { InjectiveRfqGwRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb.client'
import { resolveEndpoint } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { validateInput } from '../extension/index.js'
import { assertSubscribeOptions } from '../actions/schemas.js'
import { toSettlement, createSettlementRequestSchema } from './settlement.js'
import {
  createGrpcTransport,
  createGrpcStreamSubscription,
} from '../transport/index.js'
import {
  StreamError,
  makeErrorGuard,
  ValidationError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { RfqConfigOptions } from './config.js'
import type { RfqSettlement, FetchSettlementRequest } from './settlement.js'
import type {
  Subscription,
  SubscribeOptions,
  TransportContext,
} from '../types/index.js'

export type SubscribeSettlementError =
  | StreamError
  | ValidationError
  | UnexpectedResponseError

export const SubscribeSettlementError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  ValidationError,
  UnexpectedResponseError,
)

/**
 * Follows what becomes of a signed request. The server only sends changes, so
 * fetch the settlement as well when it may be settled already.
 *
 * Experimental: it can change in any release.
 *
 * @example
 * ```ts
 * for await (const { status } of experimental_subscribeSettlement(client, {
 *   clientId,
 * })) {
 *   if (status === 'completed') {
 *     break
 *   }
 * }
 * ```
 *
 * @throws {@link SubscribeSettlementError}
 */
export const experimental_subscribeSettlement = (
  { [CLIENT_INTERNAL]: { network, connectTo } }: TransportContext,
  request: FetchSettlementRequest,
  options?: SubscribeOptions & RfqConfigOptions,
): Subscription<RfqSettlement> => {
  const { clientId } = validateInput(createSettlementRequestSchema(), request)

  assertSubscribeOptions(options)

  const url = resolveEndpoint(network, 'gateway', options)
  const service = new InjectiveRfqGwRPCClient(
    connectTo?.(url) ?? createGrpcTransport(url),
  )

  return createGrpcStreamSubscription({
    options,
    map: toSettlement,
    openStream: (rpcOptions) =>
      service.streamSettlement({ id: clientId }, rpcOptions),
  })
}
