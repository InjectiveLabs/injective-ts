import { BondStatus } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/staking_pb'
import { formatUnits } from '../../encoding/decimal.js'
import { fromTimestampProto } from '../../encoding/time.js'
import { BondStatus as ValidatorBondStatus } from './types.js'
import { decodeResponse, UnexpectedResponseError } from '../../errors/index.js'
import type { DecCoin } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/v1beta1/coin_pb'
import type {
  Validator,
  DelegationResponse,
  UnbondingDelegation,
  RedelegationResponse,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/staking_pb'
import type { ProtoTimestamp } from '../../encoding/time.js'
import type {
  DecCoinAmount,
  ValidatorInfo,
  DelegationInfo,
  RedelegationInfo,
  UnbondingDelegationInfo,
} from './types.js'

const DEC_DECIMALS = 18

const BOND_STATUSES: Record<BondStatus, ValidatorBondStatus> = {
  [BondStatus.UNSPECIFIED]: 'unspecified',
  [BondStatus.UNBONDED]: 'unbonded',
  [BondStatus.UNBONDING]: 'unbonding',
  [BondStatus.BONDED]: 'bonded',
}

/** The chain sends its decimals as integers, scaled by 10^18. */
const formatDec = (value = '0'): string =>
  formatUnits(BigInt(value), DEC_DECIMALS)

const toCompletion = (timestamp?: ProtoTimestamp) => {
  const completionTime = fromTimestampProto(timestamp)

  return completionTime && { completionTime }
}

const decodeDecCoinAmount = ({ denom, amount }: DecCoin): DecCoinAmount => ({
  denom,
  baseAmount: formatDec(amount),
})

const decodeValidatorInfo = (validator: Validator): ValidatorInfo => {
  const { description, commission } = validator
  const rates = commission?.commissionRates
  const updateTime = fromTimestampProto(commission?.updateTime)
  const unbondingTime = fromTimestampProto(validator.unbondingTime)

  return {
    address: validator.operatorAddress,
    status: BOND_STATUSES[validator.status] ?? ValidatorBondStatus.unspecified,
    jailed: validator.jailed,
    tokens: BigInt(validator.tokens),
    delegatorShares: formatDec(validator.delegatorShares),
    description: {
      moniker: description?.moniker ?? '',
      identity: description?.identity ?? '',
      website: description?.website ?? '',
      securityContact: description?.securityContact ?? '',
      details: description?.details ?? '',
    },
    commission: {
      rate: formatDec(rates?.rate),
      maxRate: formatDec(rates?.maxRate),
      maxChangeRate: formatDec(rates?.maxChangeRate),
      ...(updateTime && { updateTime }),
    },
    minSelfDelegation: BigInt(validator.minSelfDelegation),
    unbondingHeight: validator.unbondingHeight,
    ...(unbondingTime && { unbondingTime }),
  }
}

const decodeDelegationInfo = ({
  balance,
  delegation,
}: DelegationResponse): DelegationInfo => {
  if (!delegation || !balance) {
    throw new UnexpectedResponseError('The delegation is incomplete')
  }

  return {
    delegator: delegation.delegatorAddress,
    validator: delegation.validatorAddress,
    shares: formatDec(delegation.shares),
    balance: BigInt(balance.amount),
  }
}

const decodeUnbondingDelegationInfo = ({
  entries,
  delegatorAddress,
  validatorAddress,
}: UnbondingDelegation): UnbondingDelegationInfo => ({
  delegator: delegatorAddress,
  validator: validatorAddress,
  entries: entries.map((entry) => ({
    creationHeight: entry.creationHeight,
    ...toCompletion(entry.completionTime),
    initialBalance: BigInt(entry.initialBalance),
    balance: BigInt(entry.balance),
  })),
})

const decodeRedelegationInfo = ({
  entries,
  redelegation,
}: RedelegationResponse): RedelegationInfo => {
  if (!redelegation) {
    throw new UnexpectedResponseError('The redelegation is incomplete')
  }

  return {
    delegator: redelegation.delegatorAddress,
    srcValidator: redelegation.validatorSrcAddress,
    dstValidator: redelegation.validatorDstAddress,
    entries: entries.map(({ balance, redelegationEntry: entry }) => {
      if (!entry) {
        throw new UnexpectedResponseError('The redelegation is incomplete')
      }

      return {
        creationHeight: entry.creationHeight,
        ...toCompletion(entry.completionTime),
        initialBalance: BigInt(entry.initialBalance),
        balance: BigInt(balance),
        dstShares: formatDec(entry.sharesDst),
      }
    }),
  }
}

export const toDecCoinAmount = (coin: DecCoin): DecCoinAmount =>
  decodeResponse(() => decodeDecCoinAmount(coin))

export const toValidatorInfo = (validator: Validator): ValidatorInfo =>
  decodeResponse(() => decodeValidatorInfo(validator))

export const toDelegationInfo = (
  response: DelegationResponse,
): DelegationInfo => decodeResponse(() => decodeDelegationInfo(response))

export const toUnbondingDelegationInfo = (
  delegation: UnbondingDelegation,
): UnbondingDelegationInfo =>
  decodeResponse(() => decodeUnbondingDelegationInfo(delegation))

export const toRedelegationInfo = (
  response: RedelegationResponse,
): RedelegationInfo => decodeResponse(() => decodeRedelegationInfo(response))
