import { send } from './send.js'
import { fetchTx } from './fetchTx.js'
import { simulate } from './simulate.js'
import { waitForTx } from './waitForTx.js'
import { fetchAccount } from './fetchAccount.js'
import { broadcastRaw } from './broadcastRaw.js'
import { isSigningContext } from '../context.js'
import type { TxMsgs } from './schemas.js'
import type { FetchTxRequest } from './fetchTx.js'
import type { WaitForTxRequest } from './waitForTx.js'
import type { FetchAccountRequest } from './fetchAccount.js'
import type { BroadcastRawRequest } from './broadcastRaw.js'
import type { BroadcastRawOptions } from '../../tx/index.js'
import type {
  TxReceipt,
  AccountInfo,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
  ClientDecorator,
  ExecuteTxOptions,
  SimulateTxResult,
  WaitForTxOptions,
  SimulateTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type TxReadActions = {
  /**
   * Fetches the account number, the sequence and the public key of an account.
   * An account that never received anything is a `GrpcTransportError` with the
   * code `NOT_FOUND`, and one that nobody controls, like a module's, is an
   * `UnexpectedResponseError`.
   *
   * @example
   * ```ts
   * const { sequence } = await client.tx.fetchAccount({ address: 'inj1...' })
   * ```
   *
   * @throws `FetchAccountError`
   */
  fetchAccount(
    request: FetchAccountRequest,
    options?: RequestOptions,
  ): Promise<AccountInfo>
  /**
   * Fetches a transaction that is in a block, whether it succeeded or not:
   * check `code`. Any other is a `GrpcTransportError` with the code
   * `NOT_FOUND`.
   *
   * @example
   * ```ts
   * const { code, height } = await client.tx.fetchTx({ hash: txHash })
   * ```
   *
   * @throws `FetchTxError`
   */
  fetchTx(request: FetchTxRequest, options?: RequestOptions): Promise<TxReceipt>
  /**
   * Waits until a transaction is in a block. Throws a `ChainError` when it
   * failed there, and a `TimeoutError` when it takes too long. It may still be
   * included after that.
   *
   * @example
   * ```ts
   * const { height } = await client.tx.waitForTx({ hash: txHash })
   * ```
   *
   * @throws `WaitForTxError`
   */
  waitForTx(
    request: WaitForTxRequest,
    options?: WaitForTxOptions,
  ): Promise<TxReceipt>
  /**
   * Sends a transaction that was signed elsewhere, exactly once. Resolves once
   * it is in a block or, with `confirm: 'broadcast'`, once the node accepted
   * it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.tx.broadcastRaw({ txBytes })
   * ```
   *
   * @throws `BroadcastRawError`
   */
  broadcastRaw(
    request: BroadcastRawRequest,
    options?: BroadcastRawOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  broadcastRaw(
    request: BroadcastRawRequest,
    options: BroadcastRawOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  broadcastRaw(
    request: BroadcastRawRequest,
    options?: BroadcastRawOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type TxWriteActions = {
  /**
   * Estimates the gas and the fee of the messages in one transaction, without
   * signing it. Messages that would fail are a `GrpcTransportError`.
   *
   * @example
   * ```ts
   * const { fee, gasLimit } = await client.tx.simulate([msg1, msg2])
   * ```
   *
   * @throws `SimulateError`
   */
  simulate(msgs: TxMsgs, options?: SimulateTxOptions): Promise<SimulateTxResult>
  /**
   * Signs and sends the messages as one transaction: either all of them take
   * effect or none does. Resolves once it is in a block or, with
   * `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.tx.send([msg1, msg2])
   * ```
   *
   * @throws `SendError`
   */
  send(
    msgs: TxMsgs,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  send(
    msgs: TxMsgs,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  send(
    msgs: TxMsgs,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type TxScope = {
  readonly tx: TxReadActions
}

export type TxSigningScope = {
  readonly tx: TxReadActions & TxWriteActions
}

// `any`, because an arrow function can't have the overloads of the method.
const bindReadActions = (context: ClientContext): TxReadActions => ({
  fetchAccount: (request, options) => fetchAccount(context, request, options),
  fetchTx: (request, options) => fetchTx(context, request, options),
  waitForTx: (request, options) => waitForTx(context, request, options),
  broadcastRaw: (
    request: BroadcastRawRequest,
    options?: BroadcastRawOptions,
  ): Promise<any> => broadcastRaw(context, request, options),
})

const bindWriteActions = (context: SigningClientContext): TxWriteActions => ({
  simulate: (msgs, options) => simulate(context, msgs, options),
  send: (msgs: TxMsgs, options?: ExecuteTxOptions): Promise<any> =>
    send(context, msgs, options),
})

/**
 * Adds `client.tx`: accounts, transactions, and sending any messages. Signing
 * needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet, signer }).extend(tx())
 * const { txHash } = await client.tx.send([msg1, msg2])
 * ```
 */
export const tx = (): ClientDecorator<TxScope, TxSigningScope> => {
  function decorate(context: SigningClientContext): TxSigningScope
  function decorate(context: ClientContext): TxScope
  function decorate(context: ClientContext): TxScope {
    const readActions = bindReadActions(context)

    return {
      tx: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
