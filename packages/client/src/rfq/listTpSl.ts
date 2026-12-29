import * as v from 'valibot'
import { InjectiveRfqRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb.client'
import { readFromRfq } from './service.js'
import { decodeResponse } from '../errors/index.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { createMarketIdSchema } from '../actions/trading/schemas.js'
import { CLIENT_INTERNAL, createPaginated } from '../types/index.js'
import { TpSlStatus, toTpSlOrder, toWireStatuses } from './tpSlOrder.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  SignerError,
  TimeoutError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { TpSlOrder } from './tpSlOrder.js'
import type { RfqRequestOptions } from './service.js'
import type { Paginated, PrepareContext } from '../types/index.js'

const MAX_LIMIT = 100

export type ListTpSlRequest = {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly trader?: string
  readonly marketId?: string
  /** Defaults to every status. */
  readonly status?: TpSlStatus | readonly TpSlStatus[]
  /** Items per page: at most 100. The server picks one when omitted. */
  readonly limit?: number
  /** A page's `nextCursor`, to resume from. */
  readonly cursor?: string
}

const createStatusSchema = () => v.picklist(Object.values(TpSlStatus))

const createRequestSchema = () =>
  v.object({
    cursor: v.optional(v.string()),
    trader: v.optional(createAddressSchema()),
    marketId: v.optional(createMarketIdSchema()),
    status: v.optional(
      v.union([
        createStatusSchema(),
        v.pipe(
          v.array(createStatusSchema()),
          v.nonEmpty('Expected at least one status'),
        ),
      ]),
    ),
    limit: v.optional(
      v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(MAX_LIMIT)),
    ),
  })

export type ListTpSlError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const ListTpSlError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

/**
 * Lists the take-profit and stop-loss orders of an account, the latest first.
 *
 * @example
 * ```ts
 * const orders = listTpSl(client, { status: 'pending' })
 *
 * for await (const { items } of orders) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListTpSlError}
 */
export const listTpSl = (
  context: PrepareContext,
  request: ListTpSlRequest = {},
  options?: RfqRequestOptions,
): Paginated<TpSlOrder> => {
  const { cursor, trader, ...query } = validateInput(
    createRequestSchema(),
    request,
  )
  const { limit = 0, status = [], marketId = '' } = query
  const statuses = [status].flat().flatMap(toWireStatuses)

  return createPaginated(
    async (token = '') => {
      const requestAddress =
        trader ??
        (await resolveSignerAddress(context, 'trader', options?.signal))
      const { next, orders } = await readFromRfq(
        context,
        {
          endpoint: 'service',
          service: InjectiveRfqRPCClient,
          call: (service, rpcOptions) =>
            service.listConditionalOrders(
              {
                token,
                marketId,
                requestAddress,
                perPage: limit,
                status: statuses,
              },
              rpcOptions,
            ),
        },
        options,
      )

      return {
        items: decodeResponse(() => orders.map(toTpSlOrder)),
        // It also has the ones of later pages.
        nextCursor: next[0],
      }
    },
    {
      query: {
        ...query,
        trader,
        method: 'listTpSl',
        chainId: context[CLIENT_INTERNAL].network.chainId,
      },
    },
  ).from(cursor)
}
