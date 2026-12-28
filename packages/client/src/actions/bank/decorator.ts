import { send } from './send.js'
import { multiSend } from './multiSend.js'
import { prepareSend } from './prepareSend.js'
import { fetchBalance } from './fetchBalance.js'
import { listBalances } from './listBalances.js'
import { isSigningContext } from '../context.js'
import { fetchSupplyOf } from './fetchSupplyOf.js'
import { listTotalSupply } from './listTotalSupply.js'
import { prepareMultiSend } from './prepareMultiSend.js'
import { fetchDenomMetadata } from './fetchDenomMetadata.js'
import { listDenomsMetadata } from './listDenomsMetadata.js'
import type { BankBalance, DenomMetadata } from './types.js'
import type { FetchBalanceRequest } from './fetchBalance.js'
import type { ListBalancesRequest } from './listBalances.js'
import type { FetchSupplyOfRequest } from './fetchSupplyOf.js'
import type { ListTotalSupplyRequest } from './listTotalSupply.js'
import type { SendRequest, PrepareSendRequest } from './prepareSend.js'
import type { FetchDenomMetadataRequest } from './fetchDenomMetadata.js'
import type { ListDenomsMetadataRequest } from './listDenomsMetadata.js'
import type {
  MultiSendRequest,
  PrepareMultiSendRequest,
} from './prepareMultiSend.js'
import type {
  Paginated,
  TxReceipt,
  EncodedMsg,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
  ClientDecorator,
  ExecuteTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type BankReadActions = {
  /**
   * Fetches how much an account has of a denom, in base units. It is zero when
   * the account has none.
   *
   * @example
   * ```ts
   * const { amount } = await client.bank.fetchBalance({
   *   address: 'inj1...',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `FetchBalanceError`
   */
  fetchBalance(
    request: FetchBalanceRequest,
    options?: RequestOptions,
  ): Promise<BankBalance>
  /**
   * Lists everything an account has in its bank balance, in base units.
   *
   * @example
   * ```ts
   * const balances = client.bank.listBalances({ address: 'inj1...' })
   *
   * for await (const { items } of balances) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListBalancesError`
   */
  listBalances(
    request: ListBalancesRequest,
    options?: RequestOptions,
  ): Paginated<BankBalance>
  /**
   * Fetches the total supply of a denom, in base units.
   *
   * @example
   * ```ts
   * const { amount } = await client.bank.fetchSupplyOf({ denom: 'inj' })
   * ```
   *
   * @throws `FetchSupplyOfError`
   */
  fetchSupplyOf(
    request: FetchSupplyOfRequest,
    options?: RequestOptions,
  ): Promise<BankBalance>
  /**
   * Lists the total supply of every denom, in base units.
   *
   * @example
   * ```ts
   * for await (const { items } of client.bank.listTotalSupply()) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListTotalSupplyError`
   */
  listTotalSupply(
    request?: ListTotalSupplyRequest,
    options?: RequestOptions,
  ): Paginated<BankBalance>
  /**
   * Fetches the name, symbol and decimals of a denom. A denom without metadata
   * is a `GrpcTransportError` with the code `NOT_FOUND`.
   *
   * @example
   * ```ts
   * const { symbol, decimals } = await client.bank.fetchDenomMetadata({
   *   denom: 'peggy0xdAC17F958D2ee523a2206206994597C13D831ec7',
   * })
   * ```
   *
   * @throws `FetchDenomMetadataError`
   */
  fetchDenomMetadata(
    request: FetchDenomMetadataRequest,
    options?: RequestOptions,
  ): Promise<DenomMetadata>
  /**
   * Lists the metadata of every denom that has it.
   *
   * @example
   * ```ts
   * for await (const { items } of client.bank.listDenomsMetadata()) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListDenomsMetadataError`
   */
  listDenomsMetadata(
    request?: ListDenomsMetadataRequest,
    options?: RequestOptions,
  ): Paginated<DenomMetadata>
  /**
   * Builds the message of a transfer without sending it, to batch it with
   * others or to simulate it. Needs no signer when `from` is given.
   *
   * @example
   * ```ts
   * const msg = await client.bank.prepareSend({
   *   from: 'inj1...',
   *   to: 'inj1...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `PrepareSendError`
   */
  prepareSend(
    request: PrepareSendRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message of a transfer to several accounts without sending it, to
   * batch it with others or to simulate it. Needs no signer when `from` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.bank.prepareMultiSend({
   *   from: 'inj1...',
   *   outputs: [
   *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '1' }] },
   *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '2.5' }] },
   *   ],
   * })
   * ```
   *
   * @throws `PrepareMultiSendError`
   */
  prepareMultiSend(
    request: PrepareMultiSendRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type BankWriteActions = {
  /**
   * Sends tokens from the signer to an account. Resolves once the transaction
   * is in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.bank.send({
   *   to: 'inj1...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * ```
   *
   * @throws `SendError`
   */
  send(
    request: SendRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  send(
    request: SendRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  send(
    request: SendRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Sends tokens from the signer to several accounts in one message. Resolves
   * once the transaction is in a block or, with `confirm: 'broadcast'`, once the
   * node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.bank.multiSend({
   *   outputs: [
   *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '1' }] },
   *     { to: 'inj1...', coins: [{ denom: 'inj', amount: '2.5' }] },
   *   ],
   * })
   * ```
   *
   * @throws `MultiSendError`
   */
  multiSend(
    request: MultiSendRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  multiSend(
    request: MultiSendRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  multiSend(
    request: MultiSendRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type BankScope = {
  readonly bank: BankReadActions
}

export type BankSigningScope = {
  readonly bank: BankReadActions & BankWriteActions
}

const bindReadActions = (context: ClientContext): BankReadActions => ({
  fetchBalance: (request, options) => fetchBalance(context, request, options),
  listBalances: (request, options) => listBalances(context, request, options),
  fetchSupplyOf: (request, options) => fetchSupplyOf(context, request, options),
  listTotalSupply: (request, options) =>
    listTotalSupply(context, request, options),
  fetchDenomMetadata: (request, options) =>
    fetchDenomMetadata(context, request, options),
  listDenomsMetadata: (request, options) =>
    listDenomsMetadata(context, request, options),
  prepareSend: (request, options) => prepareSend(context, request, options),
  prepareMultiSend: (request, options) =>
    prepareMultiSend(context, request, options),
})

// `any`, because an arrow function can't have the overloads of the method.
const bindWriteActions = (context: SigningClientContext): BankWriteActions => ({
  send: (request: SendRequest, options?: ExecuteTxOptions): Promise<any> =>
    send(context, request, options),
  multiSend: (
    request: MultiSendRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => multiSend(context, request, options),
})

/**
 * Adds `client.bank`: balances, supply, denom metadata and transfers. Sending
 * needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(bank())
 * const { amount } = await client.bank.fetchBalance({
 *   address: 'inj1...',
 *   denom: 'inj',
 * })
 * ```
 */
export const bank = (): ClientDecorator<BankScope, BankSigningScope> => {
  function decorate(context: SigningClientContext): BankSigningScope
  function decorate(context: ClientContext): BankScope
  function decorate(context: ClientContext): BankScope {
    const readActions = bindReadActions(context)

    return {
      bank: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
