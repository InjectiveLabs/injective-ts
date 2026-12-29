import { throwIfAborted } from './async.js'
import { TxStage } from '../types/index.js'
import { buildTxRaw } from '../encoding/tx.js'
import { submitOnce, submitTxBytes } from './broadcast.js'
import { fetchAccountInfo, DEFAULT_GAS_PRICE } from './gas.js'
import { signCosmosTx, signEip712Tx, signTypedData } from './signing.js'
import { injectiveToEth, normalizeAddress } from '../encoding/address.js'
import { toPayerInfo, resolvePayer, validateFeeMode } from './fee-mode.js'
import {
  isGrantRejection,
  prepareGrantedFee,
  prepareExplicitGranterFee,
} from './feeGrants.js'
import {
  emit,
  emitRecovery,
  createContent,
  forgetSequence,
  requireGateway,
  reserveSequence,
} from './run.js'
import {
  findStale,
  resolveFee,
  resolveGasPrice,
  prepareTimeoutHeight,
  resolveTimeoutHeight,
} from './estimate.js'
import {
  prepareEvmDelegatedTx,
  broadcastEvmDelegatedTx,
  broadcastCosmosDelegatedTx,
  bootstrapMissingCosmosAccount,
} from './gateway.js'
import {
  ChainError,
  isNotFound,
  FeeGrantError,
  TransportError,
  COSMOS_SDK_CODESPACE,
  INSUFFICIENT_FEE_CODE,
  SequenceMismatchError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { TxRun } from './run.js'
import type { GrantedFee } from './feeGrants.js'
import type { SequenceReservation } from './sequence.js'
import type { Payer, ResolvedFeeMode } from './fee-mode.js'
import type { CosmosAccount, Eip712Account } from './signing.js'
import type {
  TxFee,
  FeeMode,
  FeeGrantFeeMode,
  TxRecoveryEvent,
} from '../types/index.js'

export type Submission = {
  readonly txHash: string
  readonly onIncluded?: () => void
}

type FeeGrantFallback = Extract<
  TxRecoveryEvent,
  { readonly type: 'feeGrantFallback' }
>

type Reserve = (address: string) => Promise<SequenceReservation>

const uniqueLockOrder = (addresses: readonly string[]): string[] =>
  [...new Set(addresses)].sort()

const lockAccounts = <T>(
  { manager, network, request: { signal } }: TxRun,
  addresses: readonly string[],
  run: () => Promise<T>,
): Promise<T> =>
  uniqueLockOrder(addresses).reduceRight<() => Promise<T>>(
    (next, address) => () =>
      manager.runExclusive(network.chainId, address, next, signal),
    run,
  )()

const isInsufficientFee = (error: unknown): boolean =>
  error instanceof ChainError &&
  error.codespace === COSMOS_SDK_CODESPACE &&
  error.code === INSUFFICIENT_FEE_CODE

export const submitInOrder = (
  run: TxRun,
  { addresses, payer }: { addresses: readonly string[]; payer?: Payer },
  submit: (reserve: Reserve) => Promise<string>,
): Promise<string> => {
  const { manager, network, request } = run
  const invalidate = () =>
    addresses.forEach((address) => forgetSequence(run, address))

  const resync = async (
    { expectedSequence }: SequenceMismatchError,
    stale?: SequenceReservation,
  ): Promise<void> => {
    throwIfAborted(request.signal)

    if (!stale || expectedSequence === undefined) {
      await Promise.all(
        addresses.map((address) => reserveSequence(run, address)),
      )

      return
    }

    // Accounts don't include transactions that wait for a block, unlike the
    // sequence that the node expects.
    const { accountNumber } = await reserveSequence(run, stale.address)

    manager.observe(
      network.chainId,
      stale.address,
      accountNumber,
      expectedSequence,
    )
  }

  return lockAccounts(run, addresses, async () => {
    let rejection: SequenceMismatchError | undefined

    for (;;) {
      const reservations: SequenceReservation[] = []

      try {
        throwIfAborted(request.signal)

        return await submit(async (address) => {
          const reservation = await reserveSequence(run, address)

          reservations.push(reservation)

          return reservation
        })
      } catch (error) {
        if (rejection && error instanceof TransportError) {
          throw rejection
        }

        const isMismatch = error instanceof SequenceMismatchError

        if (
          isMismatch ||
          error instanceof AmbiguousBroadcastError ||
          error instanceof UnexpectedResponseError
        ) {
          invalidate()
        }

        if (isInsufficientFee(error)) {
          run.cache.gasPrice = undefined
        }

        if (!isMismatch || payer?.isPresigned || !run.takeResync()) {
          throw error
        }

        rejection = error

        const stale = findStale(error, reservations)

        await resync(error, stale).catch(() => {
          throw error
        })
        emitRecovery(run, {
          error,
          type: 'sequenceResync',
          // Callers pass the signer first in `addresses`.
          address: stale?.address ?? addresses[0]!,
          expectedSequence: error.expectedSequence,
        })
      }
    }
  })
}

const executeEip712 = async (
  run: TxRun,
  account: Eip712Account,
  fee: TxFee,
  payer?: Payer,
): Promise<string> => {
  const { manager, request } = run
  const payerAccount = payer && (await reserveSequence(run, payer.address))

  return submitInOrder(
    run,
    { payer, addresses: [account.address] },
    async (reserve) => {
      const [position, timeoutHeight] = await Promise.all([
        reserve(account.address),
        resolveTimeoutHeight(run),
      ])

      emit(run, { stage: TxStage.signing })

      const { signature, ...tx } = await signEip712Tx(
        account,
        createContent(run, fee, timeoutHeight),
        position,
        {
          signal: request.signal,
          coSign: payer?.coSign,
          payerAccountNumber: payerAccount?.accountNumber,
        },
      )
      const txHash = await submitTxBytes(
        run,
        buildTxRaw({ ...tx, signatures: [signature] }),
        request,
      )

      manager.commit(position)

      return txHash
    },
  )
}

const executeCosmos = (
  run: TxRun,
  account: CosmosAccount,
  fee: TxFee,
  payer?: Payer,
): Promise<string> => {
  const { grpc, manager, network, request } = run
  const addresses = [account.address, ...(payer ? [payer.address] : [])]

  const reservePayer = async (
    reserve: Reserve,
    { address, isShared }: Payer,
  ): Promise<SequenceReservation> => {
    if (isShared) {
      const latest = await fetchAccountInfo(grpc, address, request)

      manager.observe(
        network.chainId,
        address,
        latest.accountNumber,
        latest.sequence,
      )
    }

    return reserve(address)
  }

  return submitInOrder(run, { payer, addresses }, async (reserve) => {
    const [position, payerPosition, timeoutHeight] = await Promise.all([
      reserve(account.address),
      payer && reservePayer(reserve, payer),
      resolveTimeoutHeight(run),
    ])

    emit(run, { stage: TxStage.signing })

    const { signature, ...tx } = await signCosmosTx(
      account,
      createContent(run, fee, timeoutHeight),
      position,
      {
        signal: request.signal,
        payer: toPayerInfo(payer, payerPosition),
      },
    )

    const submit = async (): Promise<string> => {
      if (payer && payerPosition && !payer.coSign) {
        const gateway = requireGateway(run)

        return submitOnce(
          () =>
            broadcastCosmosDelegatedTx(
              gateway,
              {
                signature,
                pubKey: account.pubKey,
                senderAddress: account.address,
                txBytes: buildTxRaw({ ...tx, signatures: [] }),
              },
              request,
            ),
          { signal: request.signal },
        )
      }

      const payerSignature =
        payer?.coSign &&
        payerPosition &&
        (await payer.coSign({
          feePayer: payer.address,
          signDoc: {
            ...tx,
            chainId: network.chainId,
            accountNumber: payerPosition.accountNumber,
          },
        }))

      return submitTxBytes(
        run,
        buildTxRaw({
          ...tx,
          signatures: [signature, ...(payerSignature ? [payerSignature] : [])],
        }),
        request,
      )
    }
    const txHash = await submit()

    manager.commit(position)

    if (payerPosition) {
      manager.commit(payerPosition)
    }

    return txHash
  })
}

const executeEip712Delegation = async (
  run: TxRun,
  account: Eip712Account,
): Promise<string> => {
  const { msgs, manager, network, request, options } = run
  const { typedDataChainId } = account
  const gateway = requireGateway(run)
  const [price] = await Promise.all([
    resolveGasPrice(run),
    prepareTimeoutHeight(run),
  ])

  const reserveIfExists = async (reserve: Reserve) => {
    try {
      return await reserve(account.address)
    } catch (error) {
      if (isNotFound(error)) {
        return undefined
      }

      throw error
    }
  }

  return submitInOrder(
    run,
    { addresses: [account.address] },
    async (reserve) => {
      const [position, timeoutHeight] = await Promise.all([
        reserveIfExists(reserve),
        resolveTimeoutHeight(run),
      ])
      const prepared = await prepareEvmDelegatedTx(
        gateway,
        {
          msgs,
          timeoutHeight,
          typedDataChainId,
          account: position,
          chainId: network.chainId,
          memo: options.memo ?? '',
          gas: { price, limit: options.gas?.limit },
          signerAddress: injectiveToEth(account.address),
          eip712Version: account.signMode === 'aminoJson' ? 'v1' : 'v2',
        },
        request,
      )

      emit(run, { stage: TxStage.signing })

      const { signature, pubKey } = await signTypedData(
        account,
        prepared.typedData,
        request.signal,
      )
      const txHash = await submitOnce(
        () =>
          broadcastEvmDelegatedTx(
            gateway,
            { msgs, pubKey, prepared, signature, typedDataChainId },
            request,
          ),
        { signal: request.signal },
      )

      if (position) {
        manager.commit(position)
      }

      return txHash
    },
  )
}

const ensureCosmosAccountOnChain = async (run: TxRun): Promise<void> => {
  const { msgs, options, request, account } = run

  try {
    await reserveSequence(run, account.address)
  } catch (error) {
    if (!isNotFound(error)) {
      throw error
    }

    await bootstrapMissingCosmosAccount(
      requireGateway(run),
      {
        msgs,
        memo: options.memo ?? '',
        senderAddress: account.address,
        timeoutHeight: options.timeoutHeight ?? 0n,
        gas: { price: DEFAULT_GAS_PRICE, limit: options.gas?.limit },
      },
      request,
    )
  }
}

const submitPaid = async (
  run: TxRun,
  feeMode: ResolvedFeeMode,
): Promise<string> => {
  const { account } = run

  if (feeMode.type === 'feeDelegation') {
    if (account.type === 'eip712') {
      return executeEip712Delegation(run, account)
    }

    await ensureCosmosAccountOnChain(run)
  }

  const payer = await resolvePayer(run, feeMode)
  const parties = {
    payer: payer?.address,
    granter: feeMode.type === 'direct' ? feeMode.granter : undefined,
  }
  const fee = await resolveFee(run, parties, payer)

  return account.type === 'eip712'
    ? executeEip712(run, account, fee, payer)
    : executeCosmos(run, account, fee, payer)
}

const submitGranted = async (
  run: TxRun,
  account: CosmosAccount,
  feeMode: FeeGrantFeeMode,
): Promise<Submission> => {
  const { fallbackToDelegation } = feeMode

  if (feeMode.granter && fallbackToDelegation) {
    requireGateway(run)
  }

  const granter = feeMode.granter && normalizeAddress(feeMode.granter)

  const canDelegate = (error: unknown): boolean =>
    fallbackToDelegation === true &&
    (error instanceof FeeGrantError || isGrantRejection(error))

  const delegate = async (
    recovery: Omit<FeeGrantFallback, 'type'>,
  ): Promise<Submission> => {
    throwIfAborted(run.request.signal)

    const delegation = { type: 'feeDelegation' } as const

    validateFeeMode(run, delegation)
    emitRecovery(run, { type: 'feeGrantFallback', ...recovery })

    return { txHash: await submitPaid(run, delegation) }
  }

  let granted: GrantedFee

  try {
    granted = await (granter
      ? prepareExplicitGranterFee(run, granter)
      : prepareGrantedFee(run, feeMode))
  } catch (error) {
    if (!canDelegate(error)) {
      throw error
    }

    return delegate({
      error,
      stage: 'beforeSign',
      ...(granter && { granter }),
    })
  }

  const { fee, onFailed, onAccepted, onIncluded } = granted

  try {
    const txHash = await executeCosmos(run, account, fee)

    onAccepted()

    return { txHash, onIncluded }
  } catch (cause) {
    const error = onFailed(cause)

    if (!run.isSession || !canDelegate(error)) {
      throw error
    }

    return delegate({
      error,
      stage: 'afterSign',
      ...(fee.granter && { granter: fee.granter }),
    }).catch((failure: unknown) => {
      throw failure instanceof TransportError ? error : failure
    })
  }
}

export const submitTransaction = async (
  run: TxRun,
  feeMode: FeeMode,
): Promise<Submission> => {
  if (feeMode.type !== 'feeGrant') {
    return { txHash: await submitPaid(run, feeMode) }
  }

  const { account } = run
  const { granter, fallbackToDelegation } = feeMode

  return (granter && !fallbackToDelegation) || account.type === 'eip712'
    ? {
        txHash: await submitPaid(run, {
          type: 'direct',
          granter: granter && normalizeAddress(granter),
        }),
      }
    : submitGranted(run, account, feeMode)
}
