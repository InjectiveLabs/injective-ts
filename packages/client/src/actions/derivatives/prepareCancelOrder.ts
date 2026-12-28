import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { resolveSender } from '../trading/parties.js'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOffchainError } from './prepareErrors.js'
import { toOrderToCancel, createCancelSchema } from './cancelInput.js'
import { encodeCancelDerivativeOrder } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { CancelOrderInput } from './cancelInput.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'

export type CancelDerivativeOrderRequest = CancelOrderInput

export type PrepareCancelDerivativeOrderRequest =
  CancelDerivativeOrderRequest & {
    /** An `inj1` or `0x` address. Defaults to the signer's. */
    readonly sender?: string
  }

const createRequestSchema = () =>
  v.intersect([
    createCancelSchema(),
    v.object({ sender: v.optional(createAddressSchema()) }),
  ])

export type PrepareCancelDerivativeOrderError = PrepareOffchainError

export const PrepareCancelDerivativeOrderError = PrepareOffchainError

/**
 * Builds the message that cancels an order of any type without sending it, to
 * batch it with others or to simulate it. Needs no signer when `sender` is
 * given.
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
 * @throws {@link PrepareCancelDerivativeOrderError}
 */
export const prepareCancelOrder = async (
  context: PrepareContext,
  request: PrepareCancelDerivativeOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { sender: from, ...order } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const sender = await resolveSender(context, from, options)

  return encodeCancelDerivativeOrder({
    sender,
    ...toOrderToCancel(order, sender),
  })
}
