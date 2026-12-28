import { execute } from './execute.js'
import { migrate } from './migrate.js'
import { instantiate } from './instantiate.js'
import { isSigningContext } from '../context.js'
import { prepareExecute } from './prepareExecute.js'
import { prepareMigrate } from './prepareMigrate.js'
import { fetchContractInfo } from './fetchContractInfo.js'
import { prepareInstantiate } from './prepareInstantiate.js'
import { fetchRawContractState } from './fetchRawContractState.js'
import { fetchSmartContractState } from './fetchSmartContractState.js'
import type { ContractInfo } from './types.js'
import type { FetchContractInfoRequest } from './fetchContractInfo.js'
import type { FetchRawContractStateRequest } from './fetchRawContractState.js'
import type { ExecuteRequest, PrepareExecuteRequest } from './prepareExecute.js'
import type { MigrateRequest, PrepareMigrateRequest } from './prepareMigrate.js'
import type { FetchSmartContractStateRequest } from './fetchSmartContractState.js'
import type {
  InstantiateRequest,
  PrepareInstantiateRequest,
} from './prepareInstantiate.js'
import type {
  TxReceipt,
  EncodedMsg,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
  ClientDecorator,
  ExecuteTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type WasmReadActions = {
  /**
   * Fetches the code, creator, admin and label of a contract.
   *
   * @example
   * ```ts
   * const { codeId, admin } = await client.wasm.fetchContractInfo({
   *   contract: 'inj1...',
   * })
   * ```
   *
   * @throws `FetchContractInfoError`
   */
  fetchContractInfo(
    request: FetchContractInfoRequest,
    options?: RequestOptions,
  ): Promise<ContractInfo>
  /**
   * Queries a contract. The type of the answer is up to the caller: it is
   * parsed from JSON but not checked against `T`. An answer that is not JSON is
   * an `UnexpectedResponseError`.
   *
   * @example
   * ```ts
   * const { balance } = await client.wasm.fetchSmartContractState<{
   *   balance: string
   * }>({
   *   contract: 'inj1...',
   *   query: { balance: { address: 'inj1...' } },
   * })
   * ```
   *
   * @throws `FetchSmartContractStateError`
   */
  fetchSmartContractState<T = unknown>(
    request: FetchSmartContractStateRequest,
    options?: RequestOptions,
  ): Promise<T>
  /**
   * Reads a key of the storage of a contract. It is empty when the contract has
   * nothing there.
   *
   * @example
   * ```ts
   * const bytes = await client.wasm.fetchRawContractState({
   *   contract: 'inj1...',
   *   key: 'contract_info',
   * })
   * ```
   *
   * @throws `FetchRawContractStateError`
   */
  fetchRawContractState(
    request: FetchRawContractStateRequest,
    options?: RequestOptions,
  ): Promise<Uint8Array>
  /**
   * Builds the message that executes a contract without sending it, to batch it
   * with others or to simulate it. Needs no signer when `sender` is given.
   *
   * @example
   * ```ts
   * const msg = await client.wasm.prepareExecute({
   *   sender: 'inj1...',
   *   contract: 'inj1...',
   *   msg: { deposit: {} },
   *   funds: [{ denom: 'inj', amount: '1.5' }],
   * })
   * ```
   *
   * @throws `PrepareExecuteError`
   */
  prepareExecute(
    request: PrepareExecuteRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that instantiates a contract without sending it, to
   * batch it with others or to simulate it. Needs no signer when `sender` is
   * given.
   *
   * It can't be signed with EIP-712 V1, only with V2.
   *
   * @example
   * ```ts
   * const msg = await client.wasm.prepareInstantiate({
   *   sender: 'inj1...',
   *   codeId: 1n,
   *   label: 'counter',
   *   msg: { count: 0 },
   * })
   * ```
   *
   * @throws `PrepareInstantiateError`
   */
  prepareInstantiate(
    request: PrepareInstantiateRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that migrates a contract to another code without sending
   * it, to batch it with others or to simulate it. Needs no signer when
   * `sender` is given.
   *
   * It can't be signed with EIP-712 V1, only with V2.
   *
   * @example
   * ```ts
   * const msg = await client.wasm.prepareMigrate({
   *   sender: 'inj1...',
   *   contract: 'inj1...',
   *   codeId: 2n,
   *   msg: {},
   * })
   * ```
   *
   * @throws `PrepareMigrateError`
   */
  prepareMigrate(
    request: PrepareMigrateRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type WasmWriteActions = {
  /**
   * Executes a contract as the signer. Resolves once the transaction is in a
   * block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.wasm.execute({
   *   contract: 'inj1...',
   *   msg: { deposit: {} },
   *   funds: [{ denom: 'inj', amount: '1.5' }],
   * })
   * ```
   *
   * @throws `ExecuteError`
   */
  execute(
    request: ExecuteRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  execute(
    request: ExecuteRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  execute(
    request: ExecuteRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Instantiates a contract from a stored code as the signer. Resolves once the
   * transaction is in a block or, with `confirm: 'broadcast'`, once the node
   * accepted it.
   *
   * A signer that uses EIP-712 V1 can't sign it, only one that uses V2.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.wasm.instantiate({
   *   codeId: 1n,
   *   label: 'counter',
   *   msg: { count: 0 },
   * })
   * ```
   *
   * @throws `InstantiateError`
   */
  instantiate(
    request: InstantiateRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  instantiate(
    request: InstantiateRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  instantiate(
    request: InstantiateRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Migrates a contract to another code. The signer has to be its admin.
   * Resolves once the transaction is in a block or, with `confirm:
   * 'broadcast'`, once the node accepted it.
   *
   * A signer that uses EIP-712 V1 can't sign it, only one that uses V2.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.wasm.migrate({
   *   contract: 'inj1...',
   *   codeId: 2n,
   *   msg: {},
   * })
   * ```
   *
   * @throws `MigrateError`
   */
  migrate(
    request: MigrateRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  migrate(
    request: MigrateRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  migrate(
    request: MigrateRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type WasmScope = {
  readonly wasm: WasmReadActions
}

export type WasmSigningScope = {
  readonly wasm: WasmReadActions & WasmWriteActions
}

const bindReadActions = (context: ClientContext): WasmReadActions => ({
  fetchContractInfo: (request, options) =>
    fetchContractInfo(context, request, options),
  fetchSmartContractState: <T = unknown>(
    request: FetchSmartContractStateRequest,
    options?: RequestOptions,
  ) => fetchSmartContractState<T>(context, request, options),
  fetchRawContractState: (request, options) =>
    fetchRawContractState(context, request, options),
  prepareExecute: (request, options) =>
    prepareExecute(context, request, options),
  prepareInstantiate: (request, options) =>
    prepareInstantiate(context, request, options),
  prepareMigrate: (request, options) =>
    prepareMigrate(context, request, options),
})

const bindWriteActions = (context: SigningClientContext): WasmWriteActions => ({
  execute: (
    request: ExecuteRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => execute(context, request, options),
  instantiate: (
    request: InstantiateRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => instantiate(context, request, options),
  migrate: (
    request: MigrateRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => migrate(context, request, options),
})

/**
 * Adds `client.wasm`: contract state and execution. Writing needs a client with
 * a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(wasm())
 * const { codeId } = await client.wasm.fetchContractInfo({
 *   contract: 'inj1...',
 * })
 * ```
 */
export const wasm = (): ClientDecorator<WasmScope, WasmSigningScope> => {
  function decorate(context: SigningClientContext): WasmSigningScope
  function decorate(context: ClientContext): WasmScope
  function decorate(context: ClientContext): WasmScope {
    const readActions = bindReadActions(context)

    return {
      wasm: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
