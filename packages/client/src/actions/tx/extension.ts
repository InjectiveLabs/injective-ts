import { send } from './send.js'
import { fetchTx } from './fetchTx.js'
import { simulate } from './simulate.js'
import { waitForTx } from './waitForTx.js'
import { fetchAccount } from './fetchAccount.js'
import { broadcastRaw } from './broadcastRaw.js'
import { sendPrepared } from './sendPrepared.js'
import { defineExtension } from '../../extension/index.js'
import type { TxMsgs } from './schemas.js'
import type { FetchTxRequest } from './fetchTx.js'
import type { WaitForTxRequest } from './waitForTx.js'
import type { FetchAccountRequest } from './fetchAccount.js'
import type { BroadcastRawRequest } from './broadcastRaw.js'
import type {
  BroadcastRawOptions,
  SendPreparedOptions,
  SendPreparedRequest,
} from '../../tx/index.js'
import type {
  TxReceipt,
  Extension,
  AccountInfo,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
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
   * signing it. Messages that would fail are a `ChainError`, with a `code` if the node tells it.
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
  /**
   * Signs and sends a transaction that a backend prepared, exactly as it is and
   * exactly once: with the wallet or, with `signWith: 'session'`, with the local
   * key of `autosign`. Resolves once it is in a block or, with
   * `confirm: 'broadcast'`, once the node accepted it.
   *
   * Needs a `cosmos-direct` signer. The messages are not checked: only pass on
   * what comes from a backend you trust.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.tx.sendPrepared(
   *   { txBytes, feePayerSignature },
   *   { signWith: 'session' },
   * )
   * ```
   *
   * @throws `SendPreparedError`
   */
  sendPrepared(
    request: SendPreparedRequest,
    options?: SendPreparedOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  sendPrepared(
    request: SendPreparedRequest,
    options: SendPreparedOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  sendPrepared(
    request: SendPreparedRequest,
    options?: SendPreparedOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type TxScope = {
  readonly tx: TxReadActions
}

export type TxSigningScope = {
  readonly tx: TxReadActions & TxWriteActions
}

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
  sendPrepared: (
    request: SendPreparedRequest,
    options?: SendPreparedOptions,
  ): Promise<any> => sendPrepared(context, request, options),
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
export const tx = (): Extension<'tx', TxReadActions, TxWriteActions> =>
  defineExtension({
    name: 'tx',
    read: bindReadActions,
    write: bindWriteActions,
  })
