import * as v from 'valibot'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { resolveSender, resolveSubaccountId } from '../trading/parties.js'
import { encodeCancelSpotOrder } from '../../encoding/exchange-messages.js'
import {
  hasOrderId,
  MISSING_ORDER_ID,
  createCancelEntries,
} from './cancellations.js'
import {
  SignerError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
} from '../../errors/index.js'
import type { SpotOrderToCancel } from './cancellations.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

/** Needs an `orderHash` or a `cid`. */
export type CancelSpotOrderRequest = SpotOrderToCancel

export type PrepareCancelSpotOrderRequest = CancelSpotOrderRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createCancelEntries(),
      sender: v.optional(createAddressSchema()),
    }),
    v.forward(
      v.check((order) => hasOrderId(order), MISSING_ORDER_ID),
      ['orderHash'],
    ),
  )

export type PrepareCancelSpotOrderError =
  | SignerError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError

export const PrepareCancelSpotOrderError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
)

/**
 * Builds the message that cancels a spot order without sending it, to batch it
 * with others or to simulate it. Needs no signer when `sender` is given.
 *
 * @example
 * ```ts
 * const msg = await prepareCancelOrder(client, {
 *   sender: 'inj1...',
 *   marketId: '0x...',
 *   orderHash: '0x...',
 * })
 * ```
 *
 * @throws {@link PrepareCancelSpotOrderError}
 */
export const prepareCancelOrder = async (
  context: PrepareContext,
  request: PrepareCancelSpotOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { sender: from, ...order } = validateInput(
    createRequestSchema(),
    request,
  )
  const sender = await resolveSender(context, from, options)

  return encodeCancelSpotOrder({
    ...order,
    sender,
    subaccountId: resolveSubaccountId(sender, order.subaccountId),
  })
}
