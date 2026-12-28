import * as v from 'valibot'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOffchainError } from './prepareErrors.js'
import { resolveSubaccountId } from '../trading/parties.js'
import { createSubaccountIdSchema } from '../trading/schemas.js'
import { encodeIncreasePositionMargin } from '../../encoding/exchange-messages.js'
import {
  resolvePositionMargin,
  createPositionMarginEntries,
} from './positionMargin.js'
import type { PrepareContext } from '../context.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'

export type IncreaseMarginRequest = {
  readonly marketId: string
  /** Human-readable, in the quote token, e.g. `'50'`. */
  readonly amount: string
  /** What has the position. Defaults to the subaccount `0` of the sender. */
  readonly subaccountId?: string
  /** What pays. Defaults to the subaccount of the position. */
  readonly sourceSubaccountId?: string
}

export type PrepareIncreaseMarginRequest = IncreaseMarginRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.object({
    ...createPositionMarginEntries(),
    sourceSubaccountId: v.optional(createSubaccountIdSchema()),
  })

export type PrepareIncreaseMarginError = PrepareOffchainError

export const PrepareIncreaseMarginError = PrepareOffchainError

/**
 * Builds the message that adds margin to a position without sending it, to
 * batch it with others or to simulate it. Needs no signer when `sender` is
 * given.
 *
 * @example
 * ```ts
 * const msg = await prepareIncreaseMargin(client, {
 *   sender: 'inj1...',
 *   marketId: '0x...',
 *   amount: '50',
 * })
 * ```
 *
 * @throws {@link PrepareIncreaseMarginError}
 */
export const prepareIncreaseMargin = async (
  context: PrepareContext,
  request: PrepareIncreaseMarginRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> => {
  const { sourceSubaccountId, ...input } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const { subaccountId, ...margin } = await resolvePositionMargin(
    context,
    input,
    options,
  )

  return encodeIncreasePositionMargin({
    ...margin,
    destinationSubaccountId: subaccountId,
    sourceSubaccountId: resolveSubaccountId(
      margin.sender,
      sourceSubaccountId ?? subaccountId,
      'sourceSubaccountId',
    ),
  })
}
