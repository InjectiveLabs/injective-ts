import { toBankBalance } from '../bank/normalize.js'
import { normalizeDecimalString } from '../../encoding/decimal.js'
import { decodeIndexerResponse } from '../trading/decodeIndexerResponse.js'
import type { SubaccountBalance as SubaccountBalanceMessage } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_accounts_rpc_pb'
import type {
  Portfolio,
  PositionsWithUPNL,
  SubaccountBalanceV2,
  StreamAccountPortfolioResponse,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_portfolio_rpc_pb'
import type { Hex, InjectiveAddress } from '../../types/index.js'
import type {
  PortfolioUpdate,
  AccountPortfolio,
  PositionDirection,
  PortfolioPosition,
  SubaccountBalance,
  PortfolioUpdateType,
} from './types.js'

const MS_PER_SECOND = 1_000

const MIN_MILLISECONDS = 100_000_000_000

export const UPDATE_TYPE_NAMES: Record<PortfolioUpdateType, string> = {
  bank: 'bank',
  totalBalance: 'total_balances',
  availableBalance: 'available_balances',
}

const toDecimal = (value: string): string =>
  normalizeDecimalString(value || '0')

/** The server sends some timestamps in seconds and others in milliseconds. */
const toMilliseconds = (timestamp: bigint): number => {
  const value = Number(timestamp)

  return value < MIN_MILLISECONDS ? value * MS_PER_SECOND : value
}

const toDirection = (direction: string): PositionDirection => {
  if (direction !== 'long' && direction !== 'short') {
    throw new Error(`Unknown direction: ${direction}`)
  }

  return direction
}

const toPosition = ({
  position,
  unrealizedPnl,
}: PositionsWithUPNL): PortfolioPosition[] =>
  position
    ? [
        {
          ticker: position.ticker,
          marketId: position.marketId as Hex,
          subaccountId: position.subaccountId as Hex,
          direction: toDirection(position.direction),
          quantity: toDecimal(position.quantity),
          markPrice: toDecimal(position.markPrice),
          unrealizedPnl: toDecimal(unrealizedPnl),
          chainEntryPrice: toDecimal(position.entryPrice),
          chainMargin: toDecimal(position.margin),
          chainLiquidationPrice: toDecimal(position.liquidationPrice),
          updatedAt: toMilliseconds(position.updatedAt),
        },
      ]
    : []

export const toSubaccountBalance = ({
  denom,
  deposit,
  subaccountId,
}: SubaccountBalanceMessage | SubaccountBalanceV2): SubaccountBalance =>
  decodeIndexerResponse(() => ({
    subaccountId: subaccountId as Hex,
    denom,
    deposit: {
      totalBalance: toDecimal(deposit?.totalBalance ?? ''),
      availableBalance: toDecimal(deposit?.availableBalance ?? ''),
    },
  }))

export const toAccountPortfolio = (
  address: InjectiveAddress,
  portfolio?: Portfolio,
): AccountPortfolio =>
  decodeIndexerResponse(() => ({
    address,
    bankBalances: portfolio?.bankBalances.map(toBankBalance) ?? [],
    subaccountBalances: portfolio?.subaccounts.map(toSubaccountBalance) ?? [],
    positions: portfolio?.positionsWithUpnl.flatMap(toPosition) ?? [],
  }))

const isUpdateType = (type: string): type is PortfolioUpdateType =>
  type in UPDATE_TYPE_NAMES

export const toPortfolioUpdate = ({
  type: typeName,
  denom,
  amount,
  timestamp,
  subaccountId,
}: StreamAccountPortfolioResponse): PortfolioUpdate | undefined => {
  const type = Object.keys(UPDATE_TYPE_NAMES)
    .filter(isUpdateType)
    .find((name) => UPDATE_TYPE_NAMES[name] === typeName)

  return (
    type &&
    decodeIndexerResponse(() => ({
      type,
      denom,
      amount: toDecimal(amount),
      ...(subaccountId && { subaccountId: subaccountId as Hex }),
      timestamp: toMilliseconds(timestamp),
    }))
  )
}
