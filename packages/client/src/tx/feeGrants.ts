import { requireGateway } from './run.js'
import { sleep } from '../transport/index.js'
import { watchInvalidation } from './chainCache.js'
import { prepareTxPrerequisites } from './gateway.js'
import { MESSAGE_FAILURE } from './simulationError.js'
import { abortable, throwIfAborted } from './async.js'
import { resolveFee, resolveGasPrice } from './estimate.js'
import { DEFAULT_GAS_LIMIT, DEFAULT_GAS_PRICE } from './gas.js'
import {
  ChainError,
  FeeGrantError,
  GrpcTransportError,
  InjectiveClientError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { TxRun } from './run.js'
import type { FeeGrantErrorReason } from '../errors/index.js'
import type { TxFee, EncodedMsg, FeeGrantFeeMode } from '../types/index.js'
import type {
  TxPrerequisites,
  GatewayFeeGrant,
  RejectedFeeGrant,
} from './gateway.js'

type GrantFee = {
  readonly amount: bigint
  endsAt: number
  includedAt?: number
}

type FeeGrantLedger = {
  grant?: GatewayFeeGrant
  grantedAt: number
  usedAt: number
  rejected?: RejectedFeeGrant
  fees: Set<GrantFee>
  request?: Promise<GatewayAnswer>
}

type GatewayAnswer = TxPrerequisites & {
  readonly apply: () => void
}

type RequestGrantOptions = {
  readonly canWait: boolean
  readonly onAnswer: (answer: GatewayAnswer) => void
}

export type GrantedFee = {
  readonly fee: TxFee
  readonly onAccepted: () => void
  readonly onIncluded: () => void
  readonly onFailed: (error: unknown) => unknown
}

export const MSG_EXEC = '/cosmos.authz.v1beta1.MsgExec'

const GRANTED_TYPES: readonly string[] = [
  MSG_EXEC,
  '/injective.wasmx.v1.MsgExecuteContractCompat',
]

const MAX_WAIT_MS = 10_000

const RENEWAL_MS = 60_000

const PENDING_MS = 60_000

const REJECTED_CODES: Readonly<Record<string, readonly number[]>> = {
  sdk: [5, 38],
  feegrant: [2, 3, 7],
}

const REJECTED_TEXT =
  /fee limit exceeded|fee allowance expired|message not allowed|fee-grant not found|does not allow to pay fees/

const MESSAGES: Readonly<Record<FeeGrantErrorReason, string>> = {
  rejected: 'The chain rejected the fee grant',
  unavailable: 'No fee grant is available',
  spent: 'Too little is left of the fee grant',
  notCovered: 'Fee grants do not cover the messages',
  accountNotFound: 'The chain does not know the account to grant fees to',
}

const byTransport = /* @__PURE__ */ new WeakMap<
  RpcTransport,
  Map<string, FeeGrantLedger>
>()

const byUrl = /* @__PURE__ */ new Map<string, FeeGrantLedger>()

export const feeGrantError = (
  reason: FeeGrantErrorReason,
  cause?: unknown,
): FeeGrantError => {
  const source = cause instanceof InjectiveClientError ? cause : undefined

  return new FeeGrantError(MESSAGES[reason], {
    reason,
    code: source?.code,
    status: source?.status,
    txHash: source?.txHash,
    codespace: source?.codespace,
    ...(cause !== undefined && { cause }),
  })
}

const getLedgers = (run: TxRun): Map<string, FeeGrantLedger> => {
  if (run.hasDefaultGateway) {
    return byUrl
  }

  const gateway = requireGateway(run)
  const ledgers = byTransport.get(gateway) ?? new Map()

  byTransport.set(gateway, ledgers)

  return ledgers
}

const dropUnused = (ledgers: Map<string, FeeGrantLedger>): void => {
  const now = Date.now()

  for (const [key, ledger] of ledgers) {
    const { fees, grant, usedAt, request, rejected } = ledger

    if (grant && now < grant.expiresAt) {
      continue
    }

    for (const fee of fees) {
      if (fee.endsAt <= now) {
        fees.delete(fee)
      }
    }

    if (
      !request &&
      !rejected &&
      fees.size === 0 &&
      usedAt + PENDING_MS <= now
    ) {
      ledgers.delete(key)
    }
  }
}

const getLedger = (run: TxRun): FeeGrantLedger => {
  const { account, network } = run
  const { web3Gateway } = network.endpoints
  const key = `${network.chainId} ${web3Gateway} ${account.address}`
  const ledgers = getLedgers(run)
  const known = ledgers.get(key)

  if (known) {
    known.usedAt = Date.now()

    return known
  }

  const ledger = { grantedAt: 0, fees: new Set<GrantFee>(), usedAt: Date.now() }

  dropUnused(ledgers)
  ledgers.set(key, ledger)

  return ledger
}

const covers = (
  { allowedMessages }: GatewayFeeGrant,
  msgs: readonly EncodedMsg[],
): boolean =>
  allowedMessages === 'all' ||
  msgs.every(({ typeUrl }) => allowedMessages.includes(typeUrl))

const canPay = ({ fees, grant }: FeeGrantLedger, amount: bigint): boolean => {
  const { spendLimit } = grant ?? { spendLimit: 0n }

  return (
    spendLimit === undefined ||
    [...fees].reduce((left, fee) => left - fee.amount, spendLimit) >= amount
  )
}

const findUsable = (
  ledger: FeeGrantLedger,
  msgs: readonly EncodedMsg[],
  amount: bigint,
  marginMs = 0,
): GatewayFeeGrant | undefined => {
  const { grant } = ledger

  return grant &&
    covers(grant, msgs) &&
    canPay(ledger, amount) &&
    Date.now() < grant.expiresAt - marginMs
    ? grant
    : undefined
}

const adopt = (
  ledger: FeeGrantLedger,
  grant: GatewayFeeGrant | undefined,
  askedAt: number,
): void => {
  if (
    !grant ||
    askedAt < ledger.grantedAt ||
    grant.revision === ledger.rejected?.revision
  ) {
    return
  }

  // The revision only stays the same while the chain counted no fee.
  const isUnchanged =
    grant.revision !== '' && grant.revision === ledger.grant?.revision

  for (const fee of ledger.fees) {
    const { endsAt, includedAt } = fee
    const isCounted =
      includedAt === undefined
        ? endsAt <= askedAt
        : !isUnchanged && includedAt < askedAt

    if (isCounted) {
      ledger.fees.delete(fee)
    }
  }

  ledger.grant = grant
  ledger.grantedAt = askedAt
  ledger.rejected = undefined
}

const askGateway = async (
  run: TxRun,
  ledger: FeeGrantLedger,
): Promise<GatewayAnswer> => {
  const { cache, manager, request } = run
  const { address } = run.account
  const { chainId } = run.network
  const askedAt = Date.now()
  const isInvalidated = watchInvalidation(address)
  const answer = await prepareTxPrerequisites(
    requireGateway(run),
    { address, chainId, rejectedFeeGrant: ledger.rejected },
    { ...request, signal: undefined },
  )

  return {
    ...answer,
    apply: () => {
      const { height, feeGrant, position } = answer

      if (position && !isInvalidated()) {
        manager.observe(
          chainId,
          address,
          position.accountNumber,
          position.sequence,
        )
      }

      if (height !== undefined && askedAt >= (cache.height?.readAt ?? 0)) {
        cache.height = { value: height, readAt: askedAt }
      }

      adopt(ledger, feeGrant, askedAt)
    },
  }
}

const shareRequest = async (
  run: TxRun,
  ledger: FeeGrantLedger,
): Promise<GatewayAnswer> => {
  const { signal } = run.request

  if (ledger.request) {
    try {
      return await abortable(ledger.request, signal)
    } catch {
      throwIfAborted(signal)
    }
  }

  const request = askGateway(run, ledger).finally(() => {
    if (ledger.request === request) {
      ledger.request = undefined
    }
  })

  ledger.request = request

  return abortable(request, signal)
}

const toBlockedReason = ({
  blockers,
}: TxPrerequisites): FeeGrantErrorReason => {
  if (blockers.includes('ACCOUNT_NOT_FOUND')) {
    return 'accountNotFound'
  }

  return blockers.includes('FEE_GRANT_REJECTED_REVISION')
    ? 'rejected'
    : 'unavailable'
}

const requestGrant = async (
  run: TxRun,
  ledger: FeeGrantLedger,
  { canWait, onAnswer }: RequestGrantOptions,
): Promise<void> => {
  const { signal } = run.request
  const deadline = Date.now() + MAX_WAIT_MS

  for (;;) {
    let answer: GatewayAnswer

    try {
      answer = await shareRequest(run, ledger)
    } catch (error) {
      throwIfAborted(signal)

      throw feeGrantError('unavailable', error)
    }

    const { feeGrant, retryAfterMs } = answer

    onAnswer(answer)

    if (feeGrant) {
      if (feeGrant.revision === ledger.rejected?.revision) {
        throw feeGrantError('rejected')
      }

      return
    }

    if (
      !canWait ||
      retryAfterMs <= 0 ||
      Date.now() + retryAfterMs >= deadline
    ) {
      throw feeGrantError(toBlockedReason(answer))
    }

    await sleep(retryAfterMs, signal)
    throwIfAborted(signal)
  }
}

const acquireGrant = async (
  run: TxRun,
  ledger: FeeGrantLedger,
  amount: bigint,
  { fallbackToDelegation = false }: FeeGrantFeeMode,
): Promise<GatewayFeeGrant> => {
  const { msgs } = run

  try {
    await requestGrant(run, ledger, {
      canWait: !fallbackToDelegation,
      onAnswer: ({ apply }) => apply(),
    })
  } catch (error) {
    const known = findUsable(ledger, msgs, amount)

    if (known && error instanceof FeeGrantError) {
      return known
    }

    throw error
  }

  const { grant } = ledger

  if (!grant) {
    throw feeGrantError('rejected')
  }

  if (!covers(grant, msgs)) {
    throw feeGrantError('notCovered')
  }

  if (!canPay(ledger, amount)) {
    throw feeGrantError('spent')
  }

  return grant
}

export const isGrantRejection = (
  error: unknown,
): error is InjectiveClientError => {
  if (
    !(error instanceof ChainError || error instanceof GrpcTransportError) ||
    MESSAGE_FAILURE.test(error.message)
  ) {
    return false
  }

  const { code, codespace = '' } = error

  return typeof code === 'number'
    ? (REJECTED_CODES[codespace]?.includes(code) ?? false)
    : REJECTED_TEXT.test(error.message)
}

const toGrantError = (
  ledger: FeeGrantLedger,
  { revision }: GatewayFeeGrant,
  error: unknown,
): unknown => {
  if (!isGrantRejection(error)) {
    return error
  }

  const { code, txHash } = error

  if (ledger.grant?.revision === revision) {
    ledger.grant = undefined
    ledger.rejected = revision
      ? { revision, txHash, code: typeof code === 'number' ? code : 0 }
      : undefined
  }

  return feeGrantError('rejected', error)
}

const spend = (
  ledger: FeeGrantLedger,
  amount: bigint,
): Pick<GrantedFee, 'onAccepted' | 'onIncluded'> & {
  readonly release: () => void
} => {
  const spent: GrantFee = { amount, endsAt: Infinity }

  if (ledger.grant?.spendLimit !== undefined) {
    ledger.fees.add(spent)
  }

  return {
    release: () => {
      ledger.fees.delete(spent)
    },
    onAccepted: () => {
      spent.endsAt = Date.now() + PENDING_MS
    },
    onIncluded: () => {
      spent.includedAt ??= Date.now()
    },
  }
}

const SIMULATED_FEE = DEFAULT_GAS_LIMIT * DEFAULT_GAS_PRICE

export const mayGrantPay = (msgs: readonly EncodedMsg[]): boolean =>
  msgs.every(({ typeUrl }) => GRANTED_TYPES.includes(typeUrl))

export const prepareGrantedFee = async (
  run: TxRun,
  feeMode: FeeGrantFeeMode,
): Promise<GrantedFee> => {
  const { msgs, options } = run

  if (!mayGrantPay(msgs)) {
    throw feeGrantError('notCovered')
  }

  const ledger = getLedger(run)
  const minimum = options.gas?.limit === undefined ? SIMULATED_FEE : 0n
  const known = findUsable(ledger, msgs, minimum, RENEWAL_MS)
  const [estimated] = await Promise.all([
    known ?? acquireGrant(run, ledger, minimum, feeMode),
    resolveGasPrice(run),
  ])

  let fee: TxFee

  try {
    fee = await resolveFee(run, { granter: estimated.granter })
  } catch (error) {
    throw toGrantError(ledger, estimated, error)
  }

  const amount = BigInt(fee.amount[0]?.amount ?? 0)

  if (!known && ledger.grant && !canPay(ledger, amount)) {
    throw feeGrantError('spent')
  }

  const grant =
    findUsable(ledger, msgs, amount) ??
    (await acquireGrant(run, ledger, amount, feeMode))

  if (ledger.grant && !canPay(ledger, amount)) {
    throw feeGrantError('spent')
  }

  const { release, onAccepted, onIncluded } = spend(ledger, amount)

  return {
    onAccepted,
    onIncluded,
    fee: { ...fee, granter: grant.granter },
    onFailed: (error) => {
      if (
        error instanceof AmbiguousBroadcastError ||
        error instanceof UnexpectedResponseError
      ) {
        onAccepted()

        return error
      }

      release()

      return toGrantError(ledger, grant, error)
    },
  }
}

/** The same for the caller's own `granter`, about which there is nothing to track. */
export const prepareExplicitGranterFee = async (
  run: TxRun,
  granter: string,
): Promise<GrantedFee> => ({
  fee: await resolveFee(run, { granter }),
  onAccepted: () => {},
  onIncluded: () => {},
  onFailed: (error) => error,
})

export const warmUpGrant = async (
  run: TxRun,
): Promise<GatewayAnswer | undefined> => {
  const ledger = getLedger(run)
  let latest: GatewayAnswer | undefined

  if (!findUsable(ledger, run.msgs, SIMULATED_FEE, RENEWAL_MS)) {
    await requestGrant(run, ledger, {
      canWait: true,
      onAnswer: (answer) => {
        latest = answer
      },
    })
  }

  return latest
}
