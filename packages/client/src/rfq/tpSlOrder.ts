import { RfqDirection } from './order.js'
import { UnexpectedResponseError } from '../errors/index.js'
import type { ConditionalOrderResponseType } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import type { TpSlSide } from './errors.js'
import type { TriggerKind } from './typedData.js'

export type TpSlStatus =
  | 'pending'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired'

export const TpSlStatus = {
  /** Waits for its price, or is being executed. */
  pending: 'pending',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  expired: 'expired',
} as const satisfies Record<TpSlStatus, TpSlStatus>

export type TpSlOrder = {
  readonly rfqId: bigint
  readonly trader: string
  readonly marketId: string
  readonly side: TpSlSide
  /** The direction of the position that it closes. */
  readonly positionDirection: RfqDirection
  readonly quantity: string
  readonly triggerPrice: string
  readonly worstPrice: string
  readonly minFillQuantity: string
  readonly status: TpSlStatus
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly expiresAt: Date
  /** Of the transaction that executed it, when there is one. */
  readonly txHash?: string
  /** Why it was not executed the last time. */
  readonly error?: string
}

const WIRE_STATUSES: Readonly<Record<TpSlStatus, readonly string[]>> = {
  pending: [
    'pending_trigger',
    'triggered',
    'settling',
    'submitted',
    'pending_retry',
  ],
  completed: ['completed'],
  failed: ['failed'],
  cancelled: ['cancelled'],
  expired: ['expired'],
}

export const toWireStatuses = (status: TpSlStatus): readonly string[] =>
  WIRE_STATUSES[status]

const toStatus = (wire: string): TpSlStatus => {
  const status = Object.values(TpSlStatus).find((name) =>
    WIRE_STATUSES[name].includes(wire),
  )

  if (!status) {
    throw new UnexpectedResponseError(`Unknown order status: "${wire}"`)
  }

  return status
}

const toTriggerKind = (wire: string): TriggerKind => {
  if (wire === 'mark_price_gte') {
    return 'gte'
  }

  if (wire === 'mark_price_lte') {
    return 'lte'
  }

  throw new UnexpectedResponseError(`Unknown trigger: "${wire}"`)
}

const OPPOSITE = {
  [RfqDirection.long]: RfqDirection.short,
  [RfqDirection.short]: RfqDirection.long,
} as const

export const toOppositeDirection = (direction: RfqDirection): RfqDirection =>
  OPPOSITE[direction]

const toDirection = (wire: string): RfqDirection => {
  const direction = wire.toLowerCase()

  if (direction !== RfqDirection.long && direction !== RfqDirection.short) {
    throw new UnexpectedResponseError(`Unknown direction: "${wire}"`)
  }

  return direction
}

export const toSideTrigger = (
  side: TpSlSide,
  positionDirection: RfqDirection,
): TriggerKind =>
  (side === 'takeProfit') === (positionDirection === RfqDirection.long)
    ? 'gte'
    : 'lte'

export const toTpSlOrder = (order: ConditionalOrderResponseType): TpSlOrder => {
  const positionDirection = toOppositeDirection(toDirection(order.direction))
  const isTakeProfit =
    toTriggerKind(order.triggerType) ===
    toSideTrigger('takeProfit', positionDirection)
  const error = order.errors.at(-1) || order.error

  return {
    positionDirection,
    rfqId: order.rfqId,
    marketId: order.marketId,
    quantity: order.quantity,
    trader: order.requestAddress,
    worstPrice: order.worstPrice,
    status: toStatus(order.status),
    triggerPrice: order.triggerPrice,
    side: isTakeProfit ? 'takeProfit' : 'stopLoss',
    minFillQuantity: order.minTotalFillQuantity,
    createdAt: new Date(Number(order.createdAt)),
    updatedAt: new Date(Number(order.updatedAt)),
    expiresAt: new Date(Number(order.expiresAt)),
    ...(error && { error }),
    ...(order.txHash && { txHash: order.txHash }),
  }
}
