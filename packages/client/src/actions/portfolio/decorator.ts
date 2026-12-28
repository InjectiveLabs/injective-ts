import { deposit } from './deposit.js'
import { withdraw } from './withdraw.js'
import { isSigningContext } from '../context.js'
import { fetchPortfolio } from './fetchPortfolio.js'
import { prepareDeposit } from './prepareDeposit.js'
import { prepareWithdraw } from './prepareWithdraw.js'
import { fetchSubaccounts } from './fetchSubaccounts.js'
import { subscribePortfolio } from './subscribePortfolio.js'
import { transferToSubaccount } from './transferToSubaccount.js'
import { fetchSubaccountBalances } from './fetchSubaccountBalances.js'
import { transferBetweenSubaccounts } from './transferBetweenSubaccounts.js'
import { prepareTransferToSubaccount } from './prepareTransferToSubaccount.js'
import { prepareTransferBetweenSubaccounts } from './prepareTransferBetweenSubaccounts.js'
import type { FetchPortfolioRequest } from './fetchPortfolio.js'
import type { FetchSubaccountsRequest } from './fetchSubaccounts.js'
import type { SubscribePortfolioRequest } from './subscribePortfolio.js'
import type { DepositRequest, PrepareDepositRequest } from './prepareDeposit.js'
import type { FetchSubaccountBalancesRequest } from './fetchSubaccountBalances.js'
import type {
  WithdrawRequest,
  PrepareWithdrawRequest,
} from './prepareWithdraw.js'
import type { PrepareTransferToSubaccountRequest } from './prepareTransferToSubaccount.js'
import type {
  PortfolioUpdate,
  AccountPortfolio,
  SubaccountBalance,
} from './types.js'
import type {
  TransferToSubaccountRequest,
  TransferBetweenSubaccountsRequest,
} from './funds.js'
import type { PrepareTransferBetweenSubaccountsRequest } from './prepareTransferBetweenSubaccounts.js'
import type {
  Hex,
  TxReceipt,
  EncodedMsg,
  Subscription,
  ClientContext,
  RequestOptions,
  ClientDecorator,
  BroadcastHandle,
  SubscribeOptions,
  ExecuteTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type PortfolioReadActions = {
  /**
   * Fetches everything an account has: its bank balance, the balances of its
   * subaccounts and its derivative positions. All of them are empty for an
   * account that was never used.
   *
   * @example
   * ```ts
   * const { bankBalances, positions } = await client.portfolio.fetchPortfolio({
   *   address: 'inj1...',
   * })
   * ```
   *
   * @throws `FetchPortfolioError`
   */
  fetchPortfolio(
    request: FetchPortfolioRequest,
    options?: RequestOptions,
  ): Promise<AccountPortfolio>
  /**
   * Fetches the ids of the subaccounts that an account has used.
   *
   * @example
   * ```ts
   * const subaccountIds = await client.portfolio.fetchSubaccounts({
   *   address: 'inj1...',
   * })
   * ```
   *
   * @throws `FetchSubaccountsError`
   */
  fetchSubaccounts(
    request: FetchSubaccountsRequest,
    options?: RequestOptions,
  ): Promise<readonly Hex[]>
  /**
   * Fetches the balances of a subaccount, in base units. They are strings,
   * because a trading balance can have a fraction of a base unit.
   *
   * @example
   * ```ts
   * const [balance] = await client.portfolio.fetchSubaccountBalances({
   *   subaccountId: '0x...',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `FetchSubaccountBalancesError`
   */
  fetchSubaccountBalances(
    request: FetchSubaccountBalancesRequest,
    options?: RequestOptions,
  ): Promise<readonly SubaccountBalance[]>
  /**
   * Builds the message of a deposit from the bank balance to a subaccount
   * without sending it, to batch it with others or to simulate it. Needs no
   * signer when `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.portfolio.prepareDeposit({
   *   sender: 'inj1...',
   *   subaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `PrepareDepositError`
   */
  prepareDeposit(
    request: PrepareDepositRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a withdrawal from a subaccount to the bank balance
   * without sending it, to batch it with others or to simulate it. Needs no
   * signer when `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.portfolio.prepareWithdraw({
   *   sender: 'inj1...',
   *   subaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `PrepareWithdrawError`
   */
  prepareWithdraw(
    request: PrepareWithdrawRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a transfer between two subaccounts of an account
   * without sending it, to batch it with others or to simulate it. Needs no
   * signer when `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.portfolio.prepareTransferBetweenSubaccounts({
   *   sender: 'inj1...',
   *   sourceSubaccountId: '0x...',
   *   destinationSubaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `PrepareTransferBetweenSubaccountsError`
   */
  prepareTransferBetweenSubaccounts(
    request: PrepareTransferBetweenSubaccountsRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a transfer to a subaccount of any account without
   * sending it, to batch it with others or to simulate it. Needs no signer when
   * `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.portfolio.prepareTransferToSubaccount({
   *   sender: 'inj1...',
   *   sourceSubaccountId: '0x...',
   *   destinationSubaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `PrepareTransferToSubaccountError`
   */
  prepareTransferToSubaccount(
    request: PrepareTransferToSubaccountRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Subscribes to the bank balance of an account or, with a `subaccountId`, to
   * the balances of that subaccount only. Without one, it never yields the
   * balance of a subaccount. Each item is the new value of one balance.
   *
   * It yields live changes only: neither the current balances at the start nor
   * what changed while it was reconnecting. Call `fetchPortfolio` to load the
   * initial state and to resync on reconnect (`options.onReconnect` runs right
   * before the new connection opens, so changes around the handshake can still
   * be missed).
   *
   * @example
   * ```ts
   * const updates = client.portfolio.subscribePortfolio({
   *   address: 'inj1...',
   *   subaccountId: '0x...',
   * })
   *
   * for await (const { type, denom, amount } of updates) {
   *   console.log(type, denom, amount)
   * }
   * ```
   *
   * @throws `SubscribePortfolioError`
   */
  subscribePortfolio(
    request: SubscribePortfolioRequest,
    options?: SubscribeOptions,
  ): Subscription<PortfolioUpdate>
}

export type PortfolioWriteActions = {
  /**
   * Moves tokens from the bank balance of the signer to one of its subaccounts.
   * Resolves once the transaction is in a block or, with
   * `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.portfolio.deposit({
   *   subaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `DepositError`
   */
  deposit(
    request: DepositRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  deposit(
    request: DepositRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  deposit(
    request: DepositRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Moves tokens from a subaccount of the signer to its bank balance. Resolves
   * once the transaction is in a block or, with `confirm: 'broadcast'`, once
   * the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.portfolio.withdraw({
   *   subaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `WithdrawError`
   */
  withdraw(
    request: WithdrawRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  withdraw(
    request: WithdrawRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  withdraw(
    request: WithdrawRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Moves tokens between two subaccounts of the signer. Resolves once the
   * transaction is in a block or, with `confirm: 'broadcast'`, once the node
   * accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.portfolio.transferBetweenSubaccounts({
   *   sourceSubaccountId: '0x...',
   *   destinationSubaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `TransferBetweenSubaccountsError`
   */
  transferBetweenSubaccounts(
    request: TransferBetweenSubaccountsRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  transferBetweenSubaccounts(
    request: TransferBetweenSubaccountsRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  transferBetweenSubaccounts(
    request: TransferBetweenSubaccountsRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Sends tokens from a subaccount of the signer to a subaccount of any
   * account. Resolves once the transaction is in a block or, with
   * `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.portfolio.transferToSubaccount({
   *   sourceSubaccountId: '0x...',
   *   destinationSubaccountId: '0x...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `TransferToSubaccountError`
   */
  transferToSubaccount(
    request: TransferToSubaccountRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  transferToSubaccount(
    request: TransferToSubaccountRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  transferToSubaccount(
    request: TransferToSubaccountRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type PortfolioScope = {
  readonly portfolio: PortfolioReadActions
}

export type PortfolioSigningScope = {
  readonly portfolio: PortfolioReadActions & PortfolioWriteActions
}

const bindReadActions = (context: ClientContext): PortfolioReadActions => ({
  fetchPortfolio: (request, options) =>
    fetchPortfolio(context, request, options),
  fetchSubaccounts: (request, options) =>
    fetchSubaccounts(context, request, options),
  fetchSubaccountBalances: (request, options) =>
    fetchSubaccountBalances(context, request, options),
  prepareDeposit: (request, options) =>
    prepareDeposit(context, request, options),
  prepareWithdraw: (request, options) =>
    prepareWithdraw(context, request, options),
  prepareTransferBetweenSubaccounts: (request, options) =>
    prepareTransferBetweenSubaccounts(context, request, options),
  prepareTransferToSubaccount: (request, options) =>
    prepareTransferToSubaccount(context, request, options),
  subscribePortfolio: (request, options) =>
    subscribePortfolio(context, request, options),
})

const bindWriteActions = (
  context: SigningClientContext,
): PortfolioWriteActions => ({
  deposit: (
    request: DepositRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => deposit(context, request, options),
  withdraw: (
    request: WithdrawRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => withdraw(context, request, options),
  transferBetweenSubaccounts: (
    request: TransferBetweenSubaccountsRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => transferBetweenSubaccounts(context, request, options),
  transferToSubaccount: (
    request: TransferToSubaccountRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => transferToSubaccount(context, request, options),
})

/**
 * Adds `client.portfolio`: the balances and positions of an account, and moving
 * tokens between its subaccounts. That needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(portfolio())
 * const { positions } = await client.portfolio.fetchPortfolio({
 *   address: 'inj1...',
 * })
 * ```
 */
export const portfolio = (): ClientDecorator<
  PortfolioScope,
  PortfolioSigningScope
> => {
  function decorate(context: SigningClientContext): PortfolioSigningScope
  function decorate(context: ClientContext): PortfolioScope
  function decorate(context: ClientContext): PortfolioScope {
    const readActions = bindReadActions(context)

    return {
      portfolio: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
