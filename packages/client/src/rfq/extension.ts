import { trade } from './trade.js'
import { setTpSl } from './setTpSl.js'
import { listTpSl } from './listTpSl.js'
import { fetchSetup } from './fetchSetup.js'
import { prepareSetup } from './prepareSetup.js'
import { prepareRevoke } from './prepareRevoke.js'
import { subscribeTpSl } from './subscribeTpSl.js'
import { createRfqConfigSchema } from './config.js'
import { openQuoteStream } from './openQuoteStream.js'
import { cancelTpSl, cancelAllTpSl } from './cancelTpSl.js'
import { experimental_tradeSigned } from './tradeSigned.js'
import { prepareAcceptQuotes } from './prepareAcceptQuotes.js'
import { experimental_fetchSettlement } from './settlement.js'
import { validateInput, defineExtension } from '../extension/index.js'
import { experimental_subscribeSettlement } from './subscribeSettlement.js'
import type { RfqOrder } from './order.js'
import type { TpSlOrder } from './tpSlOrder.js'
import type { ListTpSlRequest } from './listTpSl.js'
import type { CancelTpSlRequest } from './cancelTpSl.js'
import type { PrepareSetupRequest } from './prepareSetup.js'
import type { PrepareRevokeRequest } from './prepareRevoke.js'
import type { TradeOptions, RfqTradeHandle } from './trade.js'
import type { RfqConfig, RfqConfigOptions } from './config.js'
import type { SetTpSlResult, SetTpSlRequest } from './setTpSl.js'
import type { RfqSetup, FetchSetupRequest } from './fetchSetup.js'
import type { PrepareAcceptQuotesRequest } from './prepareAcceptQuotes.js'
import type { RfqSettlement, FetchSettlementRequest } from './settlement.js'
import type { QuoteStream, OpenQuoteStreamOptions } from './openQuoteStream.js'
import type {
  SubscribeTpSlOptions,
  SubscribeTpSlRequest,
} from './subscribeTpSl.js'
import type {
  RfqTradeResult,
  TradeSignedOptions,
  TradeSignedRequest,
} from './tradeSigned.js'
import type {
  Extension,
  Paginated,
  TxReceipt,
  EncodedMsg,
  Subscription,
  RequestOptions,
  SubscribeOptions,
  IncludedTxOptions,
} from '../types/index.js'

type Bound<Options extends RfqConfigOptions> = Omit<Options, 'config'>

export type RfqReadActions = {
  /**
   * Tells what an account still has to grant before it can use the features.
   * With a `sessionAddress`, that includes what the session needs to sign for it.
   *
   * What the session may send is not part of it: pass `rfqSessionGrants` to
   * `autosign`.
   *
   * @example
   * ```ts
   * const { isReady } = await client.rfq.fetchSetup({
   *   trader: 'inj1...',
   *   features: ['trade', 'tpSl'],
   * })
   * ```
   *
   * @throws `FetchSetupError`
   */
  fetchSetup(
    request: FetchSetupRequest,
    options?: RequestOptions,
  ): Promise<RfqSetup>
  /**
   * Builds the messages that grant what the features need and what is missing or
   * ends soon. It is empty when there is nothing to do. The primary wallet has to
   * sign them.
   *
   * @example
   * ```ts
   * const msgs = await client.rfq.prepareSetup({ features: ['trade'] })
   *
   * if (msgs.length > 0) {
   *   await client.tx.send(msgs, { signWith: 'wallet' })
   * }
   * ```
   *
   * @throws `PrepareSetupError`
   */
  prepareSetup(
    request: PrepareSetupRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg[]>
  /**
   * Builds the messages that end everything that a session may sign for an
   * account for RFQ. It is empty when there is nothing to end. The primary wallet
   * has to sign them. Needs only the address of the session, not its key.
   *
   * **Take-profits and stop-losses that the session signed no longer execute**
   * after that, so set them again with the wallet to keep a position protected.
   *
   * What the session may send is not part of it: that is what `autosign.revoke`
   * takes back. The grants of the account to the RFQ contract stay, because they
   * are not about the session. Take those back with `authz.revoke`.
   *
   * @example
   * ```ts
   * await client.autosign.revoke(undefined, {
   *   msgs: ({ sessionAddress }) =>
   *     client.rfq.prepareRevoke({ sessionAddress }),
   * })
   * ```
   *
   * @throws `PrepareRevokeError`
   */
  prepareRevoke(
    request: PrepareRevokeRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg[]>
  /**
   * Builds the message that trades against the quotes without sending it. It
   * keeps their order, in which the contract fills them, and doesn't check
   * whether they expired: the contract skips those that it can't fill.
   *
   * The transaction can succeed with a partial fill, or without any. Read what
   * happened with `parseRfqFills`.
   *
   * @example
   * ```ts
   * const msg = await client.rfq.prepareAcceptQuotes({ order, rfqId, quotes })
   * const receipt = await client.tx.send(msg, { timeoutBlocks: 30 })
   * const [execution] = parseRfqFills(receipt)
   * ```
   *
   * @throws `PrepareAcceptQuotesError`
   */
  prepareAcceptQuotes(
    request: PrepareAcceptQuotesRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Lists the take-profit and stop-loss orders of an account, the latest first.
   *
   * @example
   * ```ts
   * const orders = client.rfq.listTpSl({ status: 'pending' })
   *
   * for await (const { items } of orders) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListTpSlError`
   */
  listTpSl(
    request?: ListTpSlRequest,
    options?: RequestOptions,
  ): Paginated<TpSlOrder>
  /**
   * Follows the take-profit and stop-loss orders of an account. Only sends
   * changes, so list the orders as well, also in `onReconnect`.
   *
   * @example
   * ```ts
   * for await (const { side, status } of client.rfq.subscribeTpSl()) {
   *   console.log(side, status)
   * }
   * ```
   *
   * @throws `SubscribeTpSlError`
   */
  subscribeTpSl(
    request?: SubscribeTpSlRequest,
    options?: Bound<SubscribeTpSlOptions>,
  ): Subscription<TpSlOrder>
  /**
   * Looks up what became of a signed request, e.g. after a reload. It is
   * `undefined` when the server doesn't know it, which is only final once the
   * request expired.
   *
   * Experimental: it can change in any release.
   *
   * @example
   * ```ts
   * const settlement = await client.rfq.experimental_fetchSettlement({
   *   clientId,
   * })
   * ```
   *
   * @throws `FetchSettlementError`
   */
  experimental_fetchSettlement(
    request: FetchSettlementRequest,
    options?: RequestOptions,
  ): Promise<RfqSettlement | undefined>
  /**
   * Follows what becomes of a signed request. The server only sends changes, so
   * fetch the settlement as well when it may be settled already.
   *
   * Experimental: it can change in any release.
   *
   * @example
   * ```ts
   * const updates = client.rfq.experimental_subscribeSettlement({ clientId })
   *
   * for await (const { status } of updates) {
   *   if (status === 'completed') {
   *     break
   *   }
   * }
   * ```
   *
   * @throws `SubscribeSettlementError`
   */
  experimental_subscribeSettlement(
    request: FetchSettlementRequest,
    options?: SubscribeOptions,
  ): Subscription<RfqSettlement>
}

export type RfqWriteActions = {
  /**
   * Trades against the quotes of market makers. The server collects the quotes,
   * prepares the transaction and pays its fee. It is checked before it is
   * signed, so nothing but this order can be executed. Resolves with the fills
   * once the transaction is in a block or, with `confirm: 'broadcast'`, with a
   * handle.
   *
   * **It can fill less than asked for, or nothing**: check `filledQuantity`.
   *
   * After an `AmbiguousBroadcastError` the trade may still happen: look up its
   * `txHash` before trading again. `isDefinitelyNotExecuted` tells which errors
   * leave no such doubt.
   *
   * @example
   * ```ts
   * const { filledQuantity, averagePrice } = await client.rfq.trade({
   *   marketId: '0x...',
   *   direction: 'long',
   *   quantity: '10',
   *   margin: '50',
   *   worstPrice: '25.5',
   * })
   * ```
   *
   * @throws `TradeError`
   */
  trade(
    request: RfqOrder,
    options?: Bound<TradeOptions> & { readonly confirm?: 'included' },
  ): Promise<RfqTradeResult>
  /** Resolves with a handle once the node accepted the transaction. */
  trade(
    request: RfqOrder,
    options: Bound<TradeOptions> & { readonly confirm: 'broadcast' },
  ): Promise<RfqTradeHandle>
  /** Resolves with what `options.confirm` asks for. */
  trade(
    request: RfqOrder,
    options?: Bound<TradeOptions>,
  ): Promise<RfqTradeResult | RfqTradeHandle>
  /**
   * Opens a stream to request quotes on. It can be opened before there is an
   * order, and serves any number of requests.
   *
   * It never connects again: quotes of a lost connection are gone, so open
   * another one. How long to wait for quotes and which ones to take is up to the
   * app.
   *
   * @example
   * ```ts
   * const stream = await client.rfq.openQuoteStream()
   * const { rfqId, quotes } = await stream.requestQuotes(order)
   * ```
   *
   * @throws `OpenQuoteStreamError`
   */
  openQuoteStream(options?: Bound<OpenQuoteStreamOptions>): Promise<QuoteStream>
  /**
   * Sets the take-profit and stop-loss of a position, in place of the ones that
   * the market has. **One execution removes both**, also a partial one. An
   * account has one pair for each market: it can't replace that of another
   * subaccount, which has to be cancelled first.
   *
   * Both are signed before anything is cancelled, so a rejected prompt changes
   * nothing. Between the cancellation of the former orders and the new ones is a
   * moment without protection. When a new one can't be placed after that, this
   * throws a `TpSlIncompleteError` with what is `placed`, `missing` and
   * `uncertain`.
   *
   * @example
   * ```ts
   * await client.rfq.setTpSl({
   *   marketId: '0x...',
   *   positionDirection: 'long',
   *   quantity: '10',
   *   stopLoss: { triggerPrice: '20', worstPrice: '18', minFillQuantity: '1' },
   * })
   * ```
   *
   * @throws `SetTpSlError`
   */
  setTpSl(
    request: SetTpSlRequest,
    options?: IncludedTxOptions,
  ): Promise<SetTpSlResult>
  /**
   * Cancels both the take-profit and the stop-loss of a market. The contract
   * can't cancel one of them: use `setTpSl` with only the other one. Resolves
   * once the transaction is in a block.
   *
   * @example
   * ```ts
   * await client.rfq.cancelTpSl({ marketId: '0x...' })
   * ```
   *
   * @throws `CancelTpSlError`
   */
  cancelTpSl(
    request: CancelTpSlRequest,
    options?: IncludedTxOptions,
  ): Promise<TxReceipt>
  /**
   * Cancels the take-profits and stop-losses of all markets and subaccounts.
   * Resolves once the transaction is in a block.
   *
   * @example
   * ```ts
   * await client.rfq.cancelAllTpSl()
   * ```
   *
   * @throws `CancelAllTpSlError`
   */
  cancelAllTpSl(options?: IncludedTxOptions): Promise<TxReceipt>
  /**
   * Trades against the quotes of market makers with one signature. The server
   * collects the quotes, sends the transaction and pays its fee. Resolves with
   * the fills once it was executed.
   *
   * Whether a request was executed can stay unknown, which is a
   * `SettlementUncertainError`. Look it up by its `clientId` before trading
   * again.
   *
   * Experimental: it can change in any release.
   *
   * @example
   * ```ts
   * const { averagePrice } = await client.rfq.experimental_tradeSigned({
   *   marketId: '0x...',
   *   direction: 'long',
   *   quantity: '10',
   *   margin: '50',
   *   worstPrice: '25.5',
   * })
   * ```
   *
   * @throws `TradeSignedError`
   */
  experimental_tradeSigned(
    order: TradeSignedRequest,
    options?: Bound<TradeSignedOptions>,
  ): Promise<RfqTradeResult>
}

/**
 * Adds `client.rfq`: trades against the quotes of market makers, and their
 * take-profit and stop-loss orders. Trading needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createClient({ signer }).extend(rfq())
 * const stream = await client.rfq.openQuoteStream()
 * ```
 *
 * @throws `ValidationError`
 */
export const rfq = (
  config: RfqConfig = {},
): Extension<'rfq', RfqReadActions, RfqWriteActions> => {
  validateInput(createRfqConfigSchema(), config)

  return defineExtension({
    name: 'rfq',
    read: (context): RfqReadActions => ({
      fetchSetup: (request, options) =>
        fetchSetup(context, request, { ...options, config }),
      prepareSetup: (request, options) =>
        prepareSetup(context, request, { ...options, config }),
      prepareRevoke: (request, options) =>
        prepareRevoke(context, request, { ...options, config }),
      prepareAcceptQuotes: (request, options) =>
        prepareAcceptQuotes(context, request, { ...options, config }),
      listTpSl: (request, options) =>
        listTpSl(context, request, { ...options, config }),
      subscribeTpSl: (request, options) =>
        subscribeTpSl(context, request, { ...options, config }),
      experimental_fetchSettlement: (request, options) =>
        experimental_fetchSettlement(context, request, { ...options, config }),
      experimental_subscribeSettlement: (request, options) =>
        experimental_subscribeSettlement(context, request, {
          ...options,
          config,
        }),
    }),
    write: (context): RfqWriteActions => ({
      trade: (request: RfqOrder, options?: Bound<TradeOptions>): Promise<any> =>
        trade(context, request, { ...options, config }),
      openQuoteStream: (options) =>
        openQuoteStream(context, { ...options, config }),
      setTpSl: (request, options) =>
        setTpSl(context, request, { ...options, config }),
      cancelTpSl: (request, options) =>
        cancelTpSl(context, request, { ...options, config }),
      cancelAllTpSl: (options) =>
        cancelAllTpSl(context, { ...options, config }),
      experimental_tradeSigned: (order, options) =>
        experimental_tradeSigned(context, order, { ...options, config }),
    }),
  })
}
