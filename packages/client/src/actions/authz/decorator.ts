import { exec } from './exec.js'
import { grant } from './grant.js'
import { revoke } from './revoke.js'
import { listGrants } from './listGrants.js'
import { prepareExec } from './prepareExec.js'
import { prepareGrant } from './prepareGrant.js'
import { isSigningContext } from '../context.js'
import { prepareRevoke } from './prepareRevoke.js'
import { listGranterGrants } from './listGranterGrants.js'
import { listGranteeGrants } from './listGranteeGrants.js'
import type { AuthzGrant } from './types.js'
import type { ListGrantsRequest } from './listGrants.js'
import type { ListGranterGrantsRequest } from './listGranterGrants.js'
import type { ListGranteeGrantsRequest } from './listGranteeGrants.js'
import type { ExecRequest, PrepareExecRequest } from './prepareExec.js'
import type {
  GrantAuthorizationRequest,
  PrepareGrantAuthorizationRequest,
} from './prepareGrant.js'
import type {
  RevokeAuthorizationRequest,
  PrepareRevokeAuthorizationRequest,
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

export type AuthzReadActions = {
  /**
   * Lists what an account can do on behalf of another one. It has no items when
   * nothing is authorized, or not the `msgTypeUrl` that was asked for.
   *
   * @example
   * ```ts
   * const grants = client.authz.listGrants({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   * })
   *
   * for await (const { items } of grants) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListGrantsError`
   */
  listGrants(
    request: ListGrantsRequest,
    options?: RequestOptions,
  ): Paginated<AuthzGrant>
  /**
   * Lists every authorization that an account gave to others.
   *
   * @example
   * ```ts
   * const grants = client.authz.listGranterGrants({ granter: 'inj1...' })
   *
   * for await (const { items } of grants) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListGranterGrantsError`
   */
  listGranterGrants(
    request: ListGranterGrantsRequest,
    options?: RequestOptions,
  ): Paginated<AuthzGrant>
  /**
   * Lists every authorization that an account got from others.
   *
   * @example
   * ```ts
   * const grants = client.authz.listGranteeGrants({ grantee: 'inj1...' })
   *
   * for await (const { items } of grants) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListGranteeGrantsError`
   */
  listGranteeGrants(
    request: ListGranteeGrantsRequest,
    options?: RequestOptions,
  ): Paginated<AuthzGrant>
  /**
   * Builds the message of an authorization without sending it, to batch it with
   * others or to simulate it. Needs no signer when `granter` is given.
   *
   * @example
   * ```ts
   * const msg = await client.authz.prepareGrant({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   *   authorization: {
   *     type: 'contractExecutionCompat',
   *     grants: [
   *       {
   *         contract: 'inj1...',
   *         limit: { type: 'maxCalls', remaining: 100n },
   *         filter: { type: 'acceptedKeys', keys: ['swap'] },
   *       },
   *     ],
   *   },
   * })
   * ```
   *
   * @throws `PrepareGrantAuthorizationError`
   */
  prepareGrant(
    request: PrepareGrantAuthorizationRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that takes back an authorization without sending it, to
   * batch it with others or to simulate it. Needs no signer when `granter` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.authz.prepareRevoke({
   *   granter: 'inj1...',
   *   grantee: 'inj1...',
   *   msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
   * })
   * ```
   *
   * @throws `PrepareRevokeAuthorizationError`
   */
  prepareRevoke(
    request: PrepareRevokeAuthorizationRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that sends others on behalf of the accounts that
   * authorized it, without sending it, to batch it or to simulate it. Needs no
   * signer when `grantee` is given.
   *
   * @example
   * ```ts
   * const msg = await client.authz.prepareExec({
   *   grantee: 'inj1...',
   *   msgs: [msg1, msg2],
   * })
   * ```
   *
   * @throws `PrepareExecError`
   */
  prepareExec(
    request: PrepareExecRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type AuthzWriteActions = {
  /**
   * Lets an account send messages on behalf of the signer. It replaces what
   * that account could already do with the same message type. Resolves once the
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
   * const { txHash } = await client.authz.grant({
   *   grantee: 'inj1...',
   *   authorization: {
   *     type: 'generic',
   *     msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
   *   },
   *   expiration: new Date('2030-01-01'),
   * })
   * ```
   *
   * @throws `GrantAuthorizationError`
   */
  grant(
    request: GrantAuthorizationRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  grant(
    request: GrantAuthorizationRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  grant(
    request: GrantAuthorizationRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Takes back what the signer allowed an account to do with a message type.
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
   * const { txHash } = await client.authz.revoke({
   *   grantee: 'inj1...',
   *   msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
   * })
   * ```
   *
   * @throws `RevokeAuthorizationError`
   */
  revoke(
    request: RevokeAuthorizationRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  revoke(
    request: RevokeAuthorizationRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  revoke(
    request: RevokeAuthorizationRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Sends messages on behalf of the accounts that authorized the signer. Either
   * all of them take effect or none does. Resolves once the transaction is in a
   * block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const msg = await client.bank.prepareSend({
   *   from: 'inj1...',
   *   to: 'inj1...',
   *   amount: '1.5',
   *   denom: 'inj',
   * })
   * const { txHash } = await client.authz.exec({ msgs: msg })
   * ```
   *
   * @throws `ExecError`
   */
  exec(
    request: ExecRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  exec(
    request: ExecRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  exec(
    request: ExecRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type AuthzScope = {
  readonly authz: AuthzReadActions
}

export type AuthzSigningScope = {
  readonly authz: AuthzReadActions & AuthzWriteActions
}

const bindReadActions = (context: ClientContext): AuthzReadActions => ({
  listGrants: (request, options) => listGrants(context, request, options),
  listGranterGrants: (request, options) =>
    listGranterGrants(context, request, options),
  listGranteeGrants: (request, options) =>
    listGranteeGrants(context, request, options),
  prepareGrant: (request, options) => prepareGrant(context, request, options),
  prepareRevoke: (request, options) => prepareRevoke(context, request, options),
  prepareExec: (request, options) => prepareExec(context, request, options),
})

const bindWriteActions = (
  context: SigningClientContext,
): AuthzWriteActions => ({
  grant: (
    request: GrantAuthorizationRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => grant(context, request, options),
  revoke: (
    request: RevokeAuthorizationRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => revoke(context, request, options),
  exec: (request: ExecRequest, options?: ExecuteTxOptions): Promise<any> =>
    exec(context, request, options),
})

/**
 * Adds `client.authz`: what accounts let others do on their behalf. Granting,
 * revoking and executing need a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(authz())
 * const { items } = await client.authz
 *   .listGranterGrants({ granter: 'inj1...' })
 *   .firstPage()
 * ```
 */
export const authz = (): ClientDecorator<AuthzScope, AuthzSigningScope> => {
  function decorate(context: SigningClientContext): AuthzSigningScope
  function decorate(context: ClientContext): AuthzScope
  function decorate(context: ClientContext): AuthzScope {
    const readActions = bindReadActions(context)

    return {
      authz: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
