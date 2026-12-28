import { delegate } from './delegate.js'
import { undelegate } from './undelegate.js'
import { redelegate } from './redelegate.js'
import { fetchRewards } from './fetchRewards.js'
import { isSigningContext } from '../context.js'
import { fetchValidator } from './fetchValidator.js'
import { listValidators } from './listValidators.js'
import { fetchDelegation } from './fetchDelegation.js'
import { listDelegations } from './listDelegations.js'
import { prepareDelegate } from './prepareDelegate.js'
import { cancelUnbonding } from './cancelUnbonding.js'
import { withdrawRewards } from './withdrawRewards.js'
import { listRedelegations } from './listRedelegations.js'
import { prepareUndelegate } from './prepareUndelegate.js'
import { prepareRedelegate } from './prepareRedelegate.js'
import { prepareCancelUnbonding } from './prepareCancelUnbonding.js'
import { prepareWithdrawRewards } from './prepareWithdrawRewards.js'
import { listUnbondingDelegations } from './listUnbondingDelegations.js'
import type { FetchRewardsRequest } from './fetchRewards.js'
import type { FetchValidatorRequest } from './fetchValidator.js'
import type { ListValidatorsRequest } from './listValidators.js'
import type { FetchDelegationRequest } from './fetchDelegation.js'
import type { ListDelegationsRequest } from './listDelegations.js'
import type { ListRedelegationsRequest } from './listRedelegations.js'
import type { ListUnbondingDelegationsRequest } from './listUnbondingDelegations.js'
import type {
  DelegateRequest,
  PrepareDelegateRequest,
} from './prepareDelegate.js'
import type {
  UndelegateRequest,
  PrepareUndelegateRequest,
} from './prepareUndelegate.js'
import type {
  RedelegateRequest,
  PrepareRedelegateRequest,
} from './prepareRedelegate.js'
import type {
  CancelUnbondingRequest,
  PrepareCancelUnbondingRequest,
} from './prepareCancelUnbonding.js'
import type {
  WithdrawRewardsRequest,
  PrepareWithdrawRewardsRequest,
} from './prepareWithdrawRewards.js'
import type {
  RewardsInfo,
  ValidatorInfo,
  DelegationInfo,
  RedelegationInfo,
  UnbondingDelegationInfo,
} from './types.js'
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

export type StakingReadActions = {
  /**
   * Fetches a validator: its status, stake and commission. One that does not
   * exist is a `GrpcTransportError` with the code `NOT_FOUND`.
   *
   * @example
   * ```ts
   * const { tokens, commission } = await client.staking.fetchValidator({
   *   validator: 'injvaloper1...',
   * })
   * ```
   *
   * @throws `FetchValidatorError`
   */
  fetchValidator(
    request: FetchValidatorRequest,
    options?: RequestOptions,
  ): Promise<ValidatorInfo>
  /**
   * Lists the validators, of any status unless `status` is given.
   *
   * @example
   * ```ts
   * const validators = client.staking.listValidators({ status: 'bonded' })
   *
   * for await (const { items } of validators) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListValidatorsError`
   */
  listValidators(
    request?: ListValidatorsRequest,
    options?: RequestOptions,
  ): Paginated<ValidatorInfo>
  /**
   * Fetches what an account has staked with a validator. It is `undefined` when
   * the account has nothing staked with it.
   *
   * @example
   * ```ts
   * const delegation = await client.staking.fetchDelegation({
   *   delegator: 'inj1...',
   *   validator: 'injvaloper1...',
   * })
   * ```
   *
   * @throws `FetchDelegationError`
   */
  fetchDelegation(
    request: FetchDelegationRequest,
    options?: RequestOptions,
  ): Promise<DelegationInfo | undefined>
  /**
   * Lists what an account has staked, by validator.
   *
   * @example
   * ```ts
   * const delegations = client.staking.listDelegations({
   *   delegator: 'inj1...',
   * })
   *
   * for await (const { items } of delegations) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListDelegationsError`
   */
  listDelegations(
    request: ListDelegationsRequest,
    options?: RequestOptions,
  ): Paginated<DelegationInfo>
  /**
   * Lists what an account is unstaking, by validator.
   *
   * @example
   * ```ts
   * const unbondings = client.staking.listUnbondingDelegations({
   *   delegator: 'inj1...',
   * })
   *
   * for await (const { items } of unbondings) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListUnbondingDelegationsError`
   */
  listUnbondingDelegations(
    request: ListUnbondingDelegationsRequest,
    options?: RequestOptions,
  ): Paginated<UnbondingDelegationInfo>
  /**
   * Lists the stake that an account moved between validators and that can't be
   * moved again yet. A page filtered by validator may have fewer items than
   * `limit`, or none, before the last one.
   *
   * @example
   * ```ts
   * const redelegations = client.staking.listRedelegations({
   *   delegator: 'inj1...',
   * })
   *
   * for await (const { items } of redelegations) {
   *   console.log(items)
   * }
   * ```
   *
   * @throws `ListRedelegationsError`
   */
  listRedelegations(
    request: ListRedelegationsRequest,
    options?: RequestOptions,
  ): Paginated<RedelegationInfo>
  /**
   * Fetches the staking rewards that an account can withdraw, from one
   * validator or from all of them. An account without a delegation to the given
   * `validator` is a `GrpcTransportError`.
   *
   * @example
   * ```ts
   * const { total, byValidator } = await client.staking.fetchRewards({
   *   delegator: 'inj1...',
   * })
   * ```
   *
   * @throws `FetchRewardsError`
   */
  fetchRewards(
    request: FetchRewardsRequest,
    options?: RequestOptions,
  ): Promise<RewardsInfo>
  /**
   * Builds the message that stakes INJ with a validator without sending it, to
   * batch it with others or to simulate it. Needs no signer when `delegator` is
   * given.
   *
   * @example
   * ```ts
   * const msg = await client.staking.prepareDelegate({
   *   delegator: 'inj1...',
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `PrepareDelegateError`
   */
  prepareDelegate(
    request: PrepareDelegateRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that unstakes INJ from a validator without sending it,
   * to batch it with others or to simulate it. Needs no signer when `delegator`
   * is given.
   *
   * @example
   * ```ts
   * const msg = await client.staking.prepareUndelegate({
   *   delegator: 'inj1...',
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `PrepareUndelegateError`
   */
  prepareUndelegate(
    request: PrepareUndelegateRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that moves stake to another validator without sending
   * it, to batch it with others or to simulate it. Needs no signer when
   * `delegator` is given.
   *
   * @example
   * ```ts
   * const msg = await client.staking.prepareRedelegate({
   *   delegator: 'inj1...',
   *   srcValidator: 'injvaloper1...',
   *   dstValidator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `PrepareRedelegateError`
   */
  prepareRedelegate(
    request: PrepareRedelegateRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that cancels the unbonding of INJ without sending it, to
   * batch it with others or to simulate it. Needs no signer when `delegator` is
   * given.
   *
   * It can't be signed with EIP-712 V1, only with V2.
   *
   * @example
   * ```ts
   * const msg = await client.staking.prepareCancelUnbonding({
   *   delegator: 'inj1...',
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   *   creationHeight: 100_000n,
   * })
   * ```
   *
   * @throws `PrepareCancelUnbondingError`
   */
  prepareCancelUnbonding(
    request: PrepareCancelUnbondingRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
  /**
   * Builds the message that withdraws the rewards from a validator without
   * sending it, to batch it with others or to simulate it. Needs no signer when
   * `delegator` is given.
   *
   * @example
   * ```ts
   * const msg = await client.staking.prepareWithdrawRewards({
   *   delegator: 'inj1...',
   *   validator: 'injvaloper1...',
   * })
   * ```
   *
   * @throws `PrepareWithdrawRewardsError`
   */
  prepareWithdrawRewards(
    request: PrepareWithdrawRewardsRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type StakingWriteActions = {
  /**
   * Stakes INJ of the signer with a validator. Resolves once the transaction is
   * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.staking.delegate({
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `DelegateError`
   */
  delegate(
    request: DelegateRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  delegate(
    request: DelegateRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  delegate(
    request: DelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Unstakes INJ of the signer from a validator. The tokens are back in the
   * bank balance after the unbonding period. Resolves once the transaction is
   * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.staking.undelegate({
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `UndelegateError`
   */
  undelegate(
    request: UndelegateRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  undelegate(
    request: UndelegateRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  undelegate(
    request: UndelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Moves stake of the signer to another validator, without an unbonding
   * period. Resolves once the transaction is in a block or, with `confirm:
   * 'broadcast'`, once the node accepted it.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.staking.redelegate({
   *   srcValidator: 'injvaloper1...',
   *   dstValidator: 'injvaloper1...',
   *   amount: '1.5',
   * })
   * ```
   *
   * @throws `RedelegateError`
   */
  redelegate(
    request: RedelegateRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  redelegate(
    request: RedelegateRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  redelegate(
    request: RedelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Stakes INJ of the signer again with the validator it is unbonding from.
   * Resolves once the transaction is in a block or, with `confirm:
   * 'broadcast'`, once the node accepted it.
   *
   * The `creationHeight` is the one of an entry of `listUnbondingDelegations`.
   * A signer that uses EIP-712 V1 can't sign it, only one that uses V2.
   *
   * A transaction that was sent but is not seen in a block in time is an
   * `AmbiguousBroadcastError`, never a `TimeoutError` or a
   * `GrpcTransportError`. It may still be included: look up its `txHash` before
   * sending again.
   *
   * @example
   * ```ts
   * const { txHash } = await client.staking.cancelUnbonding({
   *   validator: 'injvaloper1...',
   *   amount: '1.5',
   *   creationHeight: 100_000n,
   * })
   * ```
   *
   * @throws `CancelUnbondingError`
   */
  cancelUnbonding(
    request: CancelUnbondingRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  cancelUnbonding(
    request: CancelUnbondingRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  cancelUnbonding(
    request: CancelUnbondingRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
  /**
   * Withdraws the rewards of the signer from a validator. Resolves once the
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
   * const { txHash } = await client.staking.withdrawRewards({
   *   validator: 'injvaloper1...',
   * })
   * ```
   *
   * @throws `WithdrawRewardsError`
   */
  withdrawRewards(
    request: WithdrawRewardsRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt>
  /** Resolves with a handle once the node accepted the transaction. */
  withdrawRewards(
    request: WithdrawRewardsRequest,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle>
  /** Resolves with what `options.confirm` asks for. */
  withdrawRewards(
    request: WithdrawRewardsRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle>
}

export type StakingScope = {
  readonly staking: StakingReadActions
}

export type StakingSigningScope = {
  readonly staking: StakingReadActions & StakingWriteActions
}

const bindReadActions = (context: ClientContext): StakingReadActions => ({
  fetchValidator: (request, options) =>
    fetchValidator(context, request, options),
  listValidators: (request, options) =>
    listValidators(context, request, options),
  fetchDelegation: (request, options) =>
    fetchDelegation(context, request, options),
  listDelegations: (request, options) =>
    listDelegations(context, request, options),
  listUnbondingDelegations: (request, options) =>
    listUnbondingDelegations(context, request, options),
  listRedelegations: (request, options) =>
    listRedelegations(context, request, options),
  fetchRewards: (request, options) => fetchRewards(context, request, options),
  prepareDelegate: (request, options) =>
    prepareDelegate(context, request, options),
  prepareUndelegate: (request, options) =>
    prepareUndelegate(context, request, options),
  prepareRedelegate: (request, options) =>
    prepareRedelegate(context, request, options),
  prepareCancelUnbonding: (request, options) =>
    prepareCancelUnbonding(context, request, options),
  prepareWithdrawRewards: (request, options) =>
    prepareWithdrawRewards(context, request, options),
})

const bindWriteActions = (
  context: SigningClientContext,
): StakingWriteActions => ({
  delegate: (
    request: DelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => delegate(context, request, options),
  undelegate: (
    request: UndelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => undelegate(context, request, options),
  redelegate: (
    request: RedelegateRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => redelegate(context, request, options),
  cancelUnbonding: (
    request: CancelUnbondingRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => cancelUnbonding(context, request, options),
  withdrawRewards: (
    request: WithdrawRewardsRequest,
    options?: ExecuteTxOptions,
  ): Promise<any> => withdrawRewards(context, request, options),
})

/**
 * Adds `client.staking`: validators, delegations, rewards and staking. Writing
 * needs a client with a signer.
 *
 * @example
 * ```ts
 * const client = createBaseClient({ network: mainnet }).extend(staking())
 * const { tokens } = await client.staking.fetchValidator({
 *   validator: 'injvaloper1...',
 * })
 * ```
 */
export const staking = (): ClientDecorator<
  StakingScope,
  StakingSigningScope
> => {
  function decorate(context: SigningClientContext): StakingSigningScope
  function decorate(context: ClientContext): StakingScope
  function decorate(context: ClientContext): StakingScope {
    const readActions = bindReadActions(context)

    return {
      staking: isSigningContext(context)
        ? { ...readActions, ...bindWriteActions(context) }
        : readActions,
    }
  }

  return decorate
}
