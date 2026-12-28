import { ServiceType } from '@protobuf-ts/runtime-rpc'
import { defineMessage } from '../../encoding/define-message.js'
import type { IndexerMethod } from '../trading/callIndexer.js'

export type CoinMessage = {
  readonly denom: string
  readonly amount: string
}

export type DepositMessage = {
  readonly totalBalance: string
  readonly availableBalance: string
}

export type SubaccountBalanceMessage = {
  readonly subaccountId: string
  readonly denom: string
  readonly deposit?: DepositMessage
}

export type PositionMessage = {
  readonly ticker: string
  readonly marketId: string
  readonly subaccountId: string
  readonly direction: string
  readonly quantity: string
  readonly entryPrice: string
  readonly margin: string
  readonly liquidationPrice: string
  readonly markPrice: string
  readonly updatedAt: bigint
}

export type PositionWithPnlMessage = {
  readonly position?: PositionMessage
  readonly unrealizedPnl: string
}

export type PortfolioMessage = {
  readonly bankBalances: readonly CoinMessage[]
  readonly subaccounts: readonly SubaccountBalanceMessage[]
  readonly positionsWithUpnl: readonly PositionWithPnlMessage[]
}

export type AccountInput = { readonly accountAddress: string }

export type SubaccountBalancesInput = {
  readonly subaccountId: string
  readonly denoms: readonly string[]
}

export type StreamPortfolioInput = AccountInput & {
  readonly subaccountId: string
  readonly type: string
}

export type PortfolioOutput = { readonly portfolio?: PortfolioMessage }

export type SubaccountsOutput = { readonly subaccounts: readonly string[] }

export type SubaccountBalancesOutput = {
  readonly balances: readonly SubaccountBalanceMessage[]
}

export type PortfolioUpdateMessage = {
  readonly type: string
  readonly denom: string
  readonly amount: string
  readonly subaccountId: string
  readonly timestamp: bigint
}

const PortfolioCoin = /* @__PURE__ */ defineMessage<CoinMessage>(
  'injective_portfolio_rpc.Coin',
  [
    [1, 'denom', 'string'],
    [2, 'amount', 'string'],
  ],
)

const PortfolioDeposit = /* @__PURE__ */ defineMessage<DepositMessage>(
  'injective_portfolio_rpc.SubaccountDeposit',
  [
    [1, 'total_balance', 'string'],
    [2, 'available_balance', 'string'],
  ],
)

const PortfolioSubaccount =
  /* @__PURE__ */ defineMessage<SubaccountBalanceMessage>(
    'injective_portfolio_rpc.SubaccountBalanceV2',
    [
      [1, 'subaccount_id', 'string'],
      [2, 'denom', 'string'],
      [3, 'deposit', () => PortfolioDeposit],
    ],
  )

const PortfolioPosition = /* @__PURE__ */ defineMessage<PositionMessage>(
  'injective_portfolio_rpc.DerivativePosition',
  [
    [1, 'ticker', 'string'],
    [2, 'market_id', 'string'],
    [3, 'subaccount_id', 'string'],
    [4, 'direction', 'string'],
    [5, 'quantity', 'string'],
    [6, 'entry_price', 'string'],
    [7, 'margin', 'string'],
    [8, 'liquidation_price', 'string'],
    [9, 'mark_price', 'string'],
    [12, 'updated_at', 'sint64'],
  ],
)

const PositionWithPnl = /* @__PURE__ */ defineMessage<PositionWithPnlMessage>(
  'injective_portfolio_rpc.PositionsWithUPNL',
  [
    [1, 'position', () => PortfolioPosition],
    [2, 'unrealized_pnl', 'string'],
  ],
)

const Portfolio = /* @__PURE__ */ defineMessage<PortfolioMessage>(
  'injective_portfolio_rpc.Portfolio',
  [
    [2, 'bank_balances', () => PortfolioCoin, 'repeated'],
    [3, 'subaccounts', () => PortfolioSubaccount, 'repeated'],
    [4, 'positions_with_upnl', () => PositionWithPnl, 'repeated'],
  ],
)

const AccountPortfolioRequest = /* @__PURE__ */ defineMessage<AccountInput>(
  'injective_portfolio_rpc.AccountPortfolioRequest',
  [[1, 'account_address', 'string']],
)

const AccountPortfolioResponse = /* @__PURE__ */ defineMessage<PortfolioOutput>(
  'injective_portfolio_rpc.AccountPortfolioResponse',
  [[1, 'portfolio', () => Portfolio]],
)

const StreamPortfolioRequest =
  /* @__PURE__ */ defineMessage<StreamPortfolioInput>(
    'injective_portfolio_rpc.StreamAccountPortfolioRequest',
    [
      [1, 'account_address', 'string'],
      [2, 'subaccount_id', 'string'],
      [3, 'type', 'string'],
    ],
  )

const StreamPortfolioResponse =
  /* @__PURE__ */ defineMessage<PortfolioUpdateMessage>(
    'injective_portfolio_rpc.StreamAccountPortfolioResponse',
    [
      [1, 'type', 'string'],
      [2, 'denom', 'string'],
      [3, 'amount', 'string'],
      [4, 'subaccount_id', 'string'],
      [5, 'timestamp', 'sint64'],
    ],
  )

const AccountDeposit = /* @__PURE__ */ defineMessage<DepositMessage>(
  'injective_accounts_rpc.SubaccountDeposit',
  [
    [1, 'total_balance', 'string'],
    [2, 'available_balance', 'string'],
  ],
)

const AccountSubaccount =
  /* @__PURE__ */ defineMessage<SubaccountBalanceMessage>(
    'injective_accounts_rpc.SubaccountBalance',
    [
      [1, 'subaccount_id', 'string'],
      [3, 'denom', 'string'],
      [4, 'deposit', () => AccountDeposit],
    ],
  )

const SubaccountsListRequest = /* @__PURE__ */ defineMessage<AccountInput>(
  'injective_accounts_rpc.SubaccountsListRequest',
  [[1, 'account_address', 'string']],
)

const SubaccountsListResponse =
  /* @__PURE__ */ defineMessage<SubaccountsOutput>(
    'injective_accounts_rpc.SubaccountsListResponse',
    [[1, 'subaccounts', 'string', 'repeated']],
  )

const SubaccountBalancesListRequest =
  /* @__PURE__ */ defineMessage<SubaccountBalancesInput>(
    'injective_accounts_rpc.SubaccountBalancesListRequest',
    [
      [1, 'subaccount_id', 'string'],
      [2, 'denoms', 'string', 'repeated'],
    ],
  )

const SubaccountBalancesListResponse =
  /* @__PURE__ */ defineMessage<SubaccountBalancesOutput>(
    'injective_accounts_rpc.SubaccountBalancesListResponse',
    [[1, 'balances', () => AccountSubaccount, 'repeated']],
  )

export const PortfolioService = /* @__PURE__ */ new ServiceType(
  'injective_portfolio_rpc.InjectivePortfolioRPC',
  [
    {
      name: 'AccountPortfolio',
      I: AccountPortfolioRequest,
      O: AccountPortfolioResponse,
    },
    {
      name: 'StreamAccountPortfolio',
      serverStreaming: true,
      I: StreamPortfolioRequest,
      O: StreamPortfolioResponse,
    },
  ],
)

export const AccountsService = /* @__PURE__ */ new ServiceType(
  'injective_accounts_rpc.InjectiveAccountsRPC',
  [
    {
      name: 'SubaccountsList',
      I: SubaccountsListRequest,
      O: SubaccountsListResponse,
    },
    {
      name: 'SubaccountBalancesList',
      I: SubaccountBalancesListRequest,
      O: SubaccountBalancesListResponse,
    },
  ],
)

export const ACCOUNT_PORTFOLIO: IndexerMethod<AccountInput, PortfolioOutput> = {
  service: PortfolioService,
  index: 0,
}

export const STREAM_ACCOUNT_PORTFOLIO: IndexerMethod<
  StreamPortfolioInput,
  PortfolioUpdateMessage
> = { service: PortfolioService, index: 1 }

export const SUBACCOUNTS: IndexerMethod<AccountInput, SubaccountsOutput> = {
  service: AccountsService,
  index: 0,
}

export const SUBACCOUNT_BALANCES: IndexerMethod<
  SubaccountBalancesInput,
  SubaccountBalancesOutput
> = { service: AccountsService, index: 1 }
