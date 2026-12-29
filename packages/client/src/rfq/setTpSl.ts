import * as v from 'valibot'
import { planSetup } from './setup.js'
import { listTpSl } from './listTpSl.js'
import { TpSlStatus } from './tpSlOrder.js'
import { cancelTpSl } from './cancelTpSl.js'
import { submitTpSl } from './submitTpSl.js'
import { resolveContract } from './config.js'
import { TxWriteError } from '../tx/errors.js'
import { parseUnits } from '../encoding/decimal.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { validateInput } from '../extension/index.js'
import { assertTxOptions } from '../actions/schemas.js'
import { signTypedData } from '../actions/signer/index.js'
import { buildTakerIntentTypedData } from './typedData.js'
import { createPositiveNumberSchema } from '../tx/index.js'
import { resolveOffchainSigner } from './offchainSigner.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { toSideTrigger, toOppositeDirection } from './tpSlOrder.js'
import { createMarketIdSchema } from '../actions/trading/schemas.js'
import { fetchLaneState, readCancelledLaneVersion } from './lane.js'
import { invalid, AmbiguousBroadcastError } from '../errors/index.js'
import { TpSlIncompleteError, RfqSetupRequiredError } from './errors.js'
import {
  createDirectionSchema,
  createSubaccountNonceSchema,
  createCanonicalDecimalSchema,
} from './order.js'
import type { LaneState } from './lane.js'
import type { RfqDirection } from './order.js'
import type { SignedIntent } from './submitTpSl.js'
import type { RfqConfigOptions } from './config.js'
import type { ErrorGuard } from '../errors/index.js'
import type { RfqRequestOptions } from './service.js'
import type { TpSlSide, PlacedTpSlSides } from './errors.js'
import type {
  TxReceipt,
  IncludedTxOptions,
  SigningClientContext,
} from '../types/index.js'

const DECIMALS = 18
const DAY_IN_MS = 24 * 3_600_000
const DEFAULT_LIFETIME_MS = 90 * DAY_IN_MS
const MAX_LIFETIME_MS = 100 * 365 * DAY_IN_MS
const MAX_DISTANCE_DIVISOR = 5n
const SIDES = ['takeProfit', 'stopLoss'] as const

export type TpSlTerms = {
  /** The mark price at which it is executed. */
  readonly triggerPrice: string
  /**
   * Not executed beyond it. Within 20% of `triggerPrice`. Times `quantity`, it
   * has to reach the `minNotional` of the market. That isn't checked here, and
   * the server only refuses it once the former orders are cancelled.
   */
  readonly worstPrice: string
  /**
   * Not executed when less than this can be filled. A high one may never be, and
   * after a partial fill the rest has no protection.
   */
  readonly minFillQuantity: string
}

export type SetTpSlRequest = {
  readonly marketId: string
  /** The direction of the position that they close. */
  readonly positionDirection: RfqDirection
  readonly quantity: string
  /** Removed when left out. At least one of the two is required. */
  readonly takeProfit?: TpSlTerms
  /** Removed when left out. At least one of the two is required. */
  readonly stopLoss?: TpSlTerms
  /**
   * The index of the subaccount. Defaults to `0`. Any other also needs the
   * feature `otherSubaccounts` of `prepareSetup`.
   */
  readonly subaccountNonce?: number
  /**
   * Defaults to 90 days, or to when what the account granted ends, if that is
   * sooner.
   */
  readonly expiresInMs?: number
}

export type SetTpSlResult = PlacedTpSlSides & {
  /** Of the transaction that cancelled the former orders, if there were any. */
  readonly cancellation?: TxReceipt
}

const toUnits = (value: string): bigint => parseUnits(value, DECIMALS)

const isWithinReach = (worstPrice: string, triggerPrice: string): boolean => {
  const trigger = toUnits(triggerPrice)
  const distance = toUnits(worstPrice) - trigger

  return (
    (distance < 0n ? -distance : distance) * MAX_DISTANCE_DIVISOR <= trigger
  )
}

const createTermsSchema = () =>
  v.pipe(
    v.object({
      worstPrice: createCanonicalDecimalSchema(),
      triggerPrice: createCanonicalDecimalSchema(),
      minFillQuantity: createCanonicalDecimalSchema(),
    }),
    v.forward(
      v.check(
        ({ worstPrice, triggerPrice }) =>
          isWithinReach(worstPrice, triggerPrice),
        'Expected a price within 20% of `triggerPrice`',
      ),
      ['worstPrice'],
    ),
  )

const createRequestSchema = () =>
  v.object({
    marketId: createMarketIdSchema(),
    quantity: createCanonicalDecimalSchema(),
    stopLoss: v.optional(createTermsSchema()),
    takeProfit: v.optional(createTermsSchema()),
    positionDirection: createDirectionSchema(),
    subaccountNonce: createSubaccountNonceSchema(),
    expiresInMs: v.optional(
      v.pipe(createPositiveNumberSchema(), v.maxValue(MAX_LIFETIME_MS)),
    ),
  })

const resolveRequest = (request: SetTpSlRequest) => {
  const resolved = validateInput(createRequestSchema(), request)
  const { quantity, stopLoss, takeProfit, positionDirection } = resolved

  if (!stopLoss && !takeProfit) {
    throw invalid(
      'takeProfit',
      'Expected a take-profit, a stop-loss or both. Use `cancelTpSl` to ' +
        'remove them',
    )
  }

  for (const side of SIDES) {
    const terms = resolved[side]

    if (terms && toUnits(terms.minFillQuantity) > toUnits(quantity)) {
      throw invalid(
        `${side}.minFillQuantity`,
        'Expected at most the whole quantity',
      )
    }
  }

  if (stopLoss && takeProfit) {
    const distance =
      toUnits(takeProfit.triggerPrice) - toUnits(stopLoss.triggerPrice)

    if (positionDirection === 'long' ? distance <= 0n : distance >= 0n) {
      throw invalid(
        'takeProfit.triggerPrice',
        'Expected the take-profit on the winning side of the stop-loss',
      )
    }
  }

  return resolved
}

const toCause = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export type SetTpSlError =
  | TxWriteError
  | TpSlIncompleteError
  | RfqSetupRequiredError

export const SetTpSlError: ErrorGuard<SetTpSlError> = {
  isError: (error): error is SetTpSlError =>
    TxWriteError.isError(error) ||
    error instanceof TpSlIncompleteError ||
    error instanceof RfqSetupRequiredError,
}

/**
 * Sets the take-profit and stop-loss of a position, in place of the ones that
 * the market has. **One execution removes both**, also a partial one. An account
 * has one pair for each market: it can't replace that of another subaccount,
 * which has to be cancelled first.
 *
 * Both are signed before anything is cancelled, so a rejected prompt changes
 * nothing. Between the cancellation of the former orders and the new ones is a
 * moment without protection. When a new one can't be placed after that, this
 * throws a `TpSlIncompleteError` with what is `placed`, `missing` and
 * `uncertain`.
 *
 * @example
 * ```ts
 * await setTpSl(client, {
 *   marketId: '0x...',
 *   positionDirection: 'long',
 *   quantity: '10',
 *   stopLoss: { triggerPrice: '20', worstPrice: '18', minFillQuantity: '1' },
 * })
 * ```
 *
 * @throws {@link SetTpSlError}
 */
export const setTpSl = async (
  context: SigningClientContext,
  request: SetTpSlRequest,
  options: IncludedTxOptions & RfqConfigOptions = {},
): Promise<SetTpSlResult> => {
  const order = resolveRequest(request)
  const { quantity, marketId, positionDirection, subaccountNonce } = order

  assertTxOptions(options)

  const { signal, config, headers, timeout, signWith } = options
  const readOptions: RfqRequestOptions = { signal, config, headers, timeout }
  const { network } = context[CLIENT_INTERNAL]
  const contract = resolveContract(network, 'rfq', options)
  const taker = await resolveSignerAddress(context, 'signer', signal)
  const lane = { taker, marketId, subaccountNonce }
  const now = Date.now()
  const requiredUntil = now + (order.expiresInMs ?? 0)

  const [state, pending, setup, signer] = await Promise.all([
    fetchLaneState(context, lane, readOptions),
    listTpSl(
      context,
      { marketId, trader: taker, status: TpSlStatus.pending },
      readOptions,
    ).firstPage(),
    planSetup(
      context,
      {
        trader: taker,
        features: subaccountNonce > 0 ? ['tpSl', 'otherSubaccounts'] : ['tpSl'],
        renewThresholdSeconds: BigInt(
          Math.ceil((order.expiresInMs ?? 0) / 1_000),
        ),
      },
      readOptions,
    ),
    resolveOffchainSigner(
      context,
      { taker, feature: 'tpSl', until: requiredUntil },
      { ...readOptions, signWith },
    ),
  ])

  if (setup.missing.length > 0) {
    throw new RfqSetupRequiredError(
      'The account has to grant the contract what it needs first',
      { missing: setup.missing },
    )
  }

  const deadline = Math.floor(
    order.expiresInMs === undefined
      ? Math.min(
          now + DEFAULT_LIFETIME_MS,
          signer.usableUntil,
          setup.expiresAt?.getTime() ?? Infinity,
        )
      : requiredUntil,
  )

  const signSides = async ({ epoch, laneVersion }: LaneState) => {
    const signed: { side: TpSlSide; order: SignedIntent }[] = []

    // One after the other, because a wallet shows one prompt at a time.
    for (const [index, side] of SIDES.entries()) {
      const terms = order[side]

      if (!terms) {
        continue
      }

      const intent = {
        epoch,
        taker,
        marketId,
        quantity,
        laneVersion,
        subaccountNonce,
        deadlineMs: BigInt(deadline),
        rfqId: BigInt(now + index),
        worstPrice: terms.worstPrice,
        triggerPrice: terms.triggerPrice,
        minFillQuantity: terms.minFillQuantity,
        direction: toOppositeDirection(positionDirection),
        triggerKind: toSideTrigger(side, positionDirection),
      }
      const { evmChainId } = signer
      const { signature } = await signTypedData(
        context,
        buildTakerIntentTypedData(intent, { contract, evmChainId }),
        { signal, signWith: signer.signWith },
      )

      signed.push({ side, order: { intent, signature, evmChainId } })
    }

    return signed
  }

  const isReplacing = pending.items.length > 0
  const expected: LaneState = {
    epoch: state.epoch,
    laneVersion: state.laneVersion + (isReplacing ? 1n : 0n),
  }
  let signed = await signSides(expected)
  const incomplete = (
    cause: unknown,
    placed: PlacedTpSlSides = {},
    uncertain: readonly TpSlSide[] = [],
  ) =>
    new TpSlIncompleteError(
      `Not every order could be placed: ${toCause(cause)}`,
      {
        cause,
        placed,
        uncertain,
        missing: signed
          .map(({ side }) => side)
          .filter((side) => !placed[side] && !uncertain.includes(side)),
      },
    )

  if (Date.now() >= deadline) {
    throw invalid('expiresInMs', 'The orders expired before they were signed')
  }

  const cancellation = isReplacing
    ? await cancelTpSl(context, { marketId, subaccountNonce }, options).catch(
        (error: unknown) => {
          throw error instanceof AmbiguousBroadcastError
            ? incomplete(error)
            : error
        },
      )
    : undefined

  if (cancellation) {
    try {
      const laneVersion = readCancelledLaneVersion(cancellation, lane)
      const actual =
        laneVersion === undefined
          ? await fetchLaneState(context, lane, readOptions)
          : { laneVersion, epoch: state.epoch }

      if (
        actual.epoch !== expected.epoch ||
        actual.laneVersion !== expected.laneVersion
      ) {
        signed = await signSides(actual)
      }
    } catch (error) {
      throw incomplete(error)
    }
  }

  const submissions = await Promise.all(
    signed.map(async ({ side, order: signedOrder }) => ({
      side,
      rfqId: signedOrder.intent.rfqId,
      submission: await submitTpSl(context, signedOrder, readOptions),
    })),
  )
  const placed: PlacedTpSlSides = Object.fromEntries(
    submissions
      .filter(({ submission }) => submission.status === 'placed')
      .map(({ side, rfqId }) => [
        side,
        { rfqId, expiresAt: new Date(deadline) },
      ]),
  )

  for (const { submission } of submissions) {
    if (submission.status !== 'placed') {
      throw incomplete(
        submission.error,
        placed,
        submissions
          .filter((other) => other.submission.status === 'uncertain')
          .map(({ side }) => side),
      )
    }
  }

  return { ...placed, ...(cancellation && { cancellation }) }
}
