import * as v from 'valibot'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOffchainError } from './prepareErrors.js'
import { resolveSubaccountId } from '../trading/parties.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { encodeDecreasePositionMargin } from '../../encoding/exchange-messages.js'
import {
  resolvePositionMargin,
  createPositionMarginEntries,
} from './positionMargin.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'

export type DecreaseMarginRequest = {
  readonly marketId: string
  /** Human-readable, in the quote token, e.g. `'50'`. */
  readonly amount: string
  /** What has the position. Defaults to the subaccount `0` of the sender. */
  readonly subaccountId?: string
  /** What gets the margin. Defaults to the subaccount of the position. */
  readonly destinationSubaccountId?: string
}

export type PrepareDecreaseMarginRequest = DecreaseMarginRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.object({
    ...createPositionMarginEntries(),
    destinationSubaccountId: v.optional(createSubaccountIdSchema()),
  })

export type PrepareDecreaseMarginError = PrepareOffchainError

export const PrepareDecreaseMarginError = PrepareOffchainError

/**
 * Builds the message that takes margin out of a position without sending it, to
 * batch it with others or to simulate it. Needs no signer when `sender` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareDecreaseMargin(client, {
 *   sender: 'inj1...',
 *   marketId: '0x...',
 *   amount: '50',
 * })
 * ```
 *
 * @throws {@link PrepareDecreaseMarginError}
 */
export const prepareDecreaseMargin = async (
  context: PrepareContext,
  request: PrepareDecreaseMarginRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { destinationSubaccountId, ...input } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const { subaccountId, ...margin } = await resolvePositionMargin(
    context,
    input,
    options,
  )

  return encodeDecreasePositionMargin({
    ...margin,
    sourceSubaccountId: subaccountId,
    destinationSubaccountId: resolveSubaccountId(
      margin.sender,
      destinationSubaccountId ?? subaccountId,
      'destinationSubaccountId',
    ),
  })
}
