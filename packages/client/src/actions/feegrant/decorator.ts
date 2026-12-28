import { grant } from './grant.js'
import { revoke } from './revoke.js'
import { prepareGrant } from './prepareGrant.js'
import { isSigningContext } from '../context.js'
import { prepareRevoke } from './prepareRevoke.js'
import { fetchAllowance } from './fetchAllowance.js'
import { listAllowances } from './listAllowances.js'
import { listAllowancesByGranter } from './listAllowancesByGranter.js'
import type { FeeGrantRecord } from './types.js'
import type { FetchAllowanceRequest } from './fetchAllowance.js'
import type { ListAllowancesRequest } from './listAllowances.js'
import type { ListAllowancesByGranterRequest } from './listAllowancesByGranter.js'
import type {
  GrantAllowanceRequest,
  PrepareGrantAllowanceRequest,
} from './prepareGrant.js'
import type {
  RevokeAllowanceRequest,
  PrepareRevokeAllowanceRequest,
} from './prepareRevoke.js'
import type {
  TxReceipt,
  Paginated,
  EncodedMsg,
  ClientContext,
  RequestOptions,
  BroadcastHandle,
  ClientDecorator,
  ExecuteTxOptions,
  SigningClientContext,
} from '../../types/index.js'

export type FeegrantReadActions = {
  /**
   * Fetches the fee allowance that an account got from another one, or
   * `undefined` when there is none.
   *
   * @example
   * ```ts
   * const record = await client.feegrant.fetchAllowance({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   * })
   * ```
   *
   * @throws `FetchAllowanceError`
   */
  fetchAllowance(
    request: FetchAllowanceRequest,
    options?: RequestOptions,
  ): Promise<FeeGrantRecord | undefined>
  /**
   * Lists every fee allowance that an account got: who pays its fees, and up to
   * how much.
   *
   * @example
   * ```ts
   * const allowances = client.feegrant.listAllowances({ grantee: 'inj1...' })
   *
   * for await (const { items } of allowances) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListAllowancesError`
   */
  listAllowances(
    request: ListAllowancesRequest,
    options?: RequestOptions,
  ): Paginated<FeeGrantRecord>
  /**
   * Lists every fee allowance that an account gave to others.
   *
   * @example
   * ```ts
   * const allowances = client.feegrant.listAllowancesByGranter({
   *   granter: 'inj1...',
   * })
   *
   * for await (const { items } of allowances) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListAllowancesByGranterError`
   */
  listAllowancesByGranter(
    request: ListAllowancesByGranterRequest,
    options?: RequestOptions,
  ): Paginated<FeeGrantRecord>
  /**
   * Builds the message of a fee allowance without sending it, to batch it with
   * others or to simulate it. Needs no signer when `granter` is given.
   *
   * @example
   * ```ts
   * const msg = await client.feegrant.prepareGrant({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   *   allowance: {
   *     type: 'periodic',
   *     periodSeconds: 86_400n,
   *     periodSpendLimit: [{ denom: 'inj', amount: 10n ** 16n }],
   *   },
   * })
   * ```
   *
   * @throws `PrepareGrantAllowanceError`
   */
  prepareGrant(
    request: PrepareGrantAllowanceRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that takes back a fee allowance without sending it, to
   * batch it with others or to simulate it. Needs no signer when `granter` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.feegrant.prepareRevoke({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   * })
   * ```
   *
   * @throws `PrepareRevokeAllowanceError`
   */
  prepareRevoke(
    request: PrepareRevokeAllowanceRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type FeegrantWriteActions = {
  /**
   * Lets an account pay its fees with the funds of the signer. The chain
   * refuses it while that account has another allowance from the signer: revoke
   * it first. Resolves once the transaction is in a block or, with
   * `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.feegrant.grant({
   *   grantee: 'inj1...',
   *   allowance: {
   *     type: 'basic',
   *     spendLimit: [{ denom: 'inj', amount: 10n ** 18n }],
   *     expiration: new Date('2030-01-01'),
   *   },
   * })
   * ```
   *
   * @throws `GrantAllowanceError`
   */
  grant(
    request: GrantAllowanceRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  grant(
    request: GrantAllowanceRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  grant(
    request: GrantAllowanceRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Takes back the fee allowance that the signer gave to an account. Resolves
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
   * const { txHash } = await client.feegrant.revoke({ grantee: 'inj1...' })
   * ```
   *
   * @throws `RevokeAllowanceError`
   */
  revoke(
    request: RevokeAllowanceRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  revoke(
    request: RevokeAllowanceRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  revoke(
    request: RevokeAllowanceRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type FeegrantScope = {
  readonly feegrant: FeegrantReadActions
}

export type FeegrantSigningScope = {
  readonly feegrant: FeegrantReadActions & FeegrantWriteActions
}

const bindReadActions = (context: ClientContext): FeegrantReadActions => ({
  fetchAllowance: (request, options) =>
    fetchAllowance(context, request, options),
  listAllowances: (request, options) =>
    listAllowances(context, request, options),
  listAllowancesByGranter: (request, options) =>
    listAllowancesByGranter(context, request, options),
  prepareGrant: (request, options) => prepareGrant(context, request, options),
  prepareRevoke: (request, options) => prepareRevoke(context, request, options),
})

const bindWriteActions = (
  context: SigningClientContext,
): FeegrantWriteActions => ({
  grant: (
    request: GrantAllowanceRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => grant(context, request, options),
  revoke: (
    request: RevokeAllowanceRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => revoke(context, request, options),
})

/**
 * Adds `client.feegrant`: the allowances with which accounts pay the fees of
 * others. Granting and revoking need a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(feegrant())
 * const record = await client.feegrant.fetchAllowance({
 *   granter: 'inj1...',
 *   grantee: 'inj1...',
 * })
 * ```
 */
export const feegrant = (): ClientDecorator<
  FeegrantScope,
  FeegrantSigningScope
> => {
  function decorate(context: SigningClientContext): FeegrantSigningScope
  function decorate(context: ClientContext): FeegrantScope
  function decorate(context: ClientContext): FeegrantScope {
    const readActions = bindReadActions(context)

    return {
      feegrant: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
