import { throwIfAborted } from './async.js'
import { TxStage } from '../types/index.js'
import { buildTxRaw } from '../encoding/tx.js'
import { injectiveToEth } from '../encoding/address.js'
import { toPayerInfo, resolvePayer } from './fee-mode.js'
import { submitOnce, submitTxBytes } from './broadcast.js'
import { signCosmosTx, signEip712Tx, signTypedData } from './signing.js'
import { createFee, fetchAccountInfo, DEFAULT_GAS_PRICE } from './gas.js'
import {
  emit,
  isNotFound,
  createContent,
  requireGateway,
  reserveSequence,
} from './run.js'
import {
  findStale,
  resolveGasLimit,
  resolveGasPrice,
  resolveTimeoutHeight,
} from './estimate.js'
import {
  SequenceMismatchError,
  AmbiguousBroadcastError,
  UnexpectedResponseError,
} from '../errors/index.js'
import {
  prepareEvmDelegatedTx,
  broadcastEvmDelegatedTx,
  broadcastCosmosDelegatedTx,
  bootstrapMissingCosmosAccount,
} from './gateway.js'
import type { TxRun } from './run.js'
import type { TxFee } from '../types/index.js'
import type { SequenceReservation } from './sequence.js'
import type { Payer, ResolvedFeeMode } from './fee-mode.js'
import type { CosmosAccount, Eip712Account } from './signing.js'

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

const submitInOrder = (
  run: TxRun,
  { addresses, payer }: { addresses: readonly string[]; payer?: Payer },
  submit: (reserve: Reserve) => Promise<string>,
): Promise<string> => {
  const { manager, network, request } = run
  const invalidate = () =>
    addresses.forEach((address) => manager.invalidate(network.chainId, address))

  const resync = async (
    error: SequenceMismatchError,
    reservations: readonly SequenceReservation[],
  ): Promise<void> => {
    const { expectedSequence } = error
    const stale = findStale(error, reservations)

    if (!stale || expectedSequence === undefined) {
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
    for (let canRetry = !payer?.isPresigned; ; canRetry = false) {
      const reservations: SequenceReservation[] = []

      throwIfAborted(request.signal)

      try {
        return await submit(async (address) => {
          const reservation = await reserveSequence(run, address)

          reservations.push(reservation)

          return reservation
        })
      } catch (error) {
        const isMismatch = error instanceof SequenceMismatchError

        if (
          isMismatch ||
          error instanceof AmbiguousBroadcastError ||
          error instanceof UnexpectedResponseError
        ) {
          invalidate()
        }

        if (!isMismatch || !canRetry) {
          throw error
        }

        await resync(error, reservations)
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
  const { grpc, manager, request } = run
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
        grpc,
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
        grpc,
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
  const price = await resolveGasPrice(run)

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

export const submitTransaction = async (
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
  const [price, limit] = await Promise.all([
    resolveGasPrice(run),
    resolveGasLimit(run, parties, payer),
  ])
  const fee = createFee(limit, price, parties)

  return account.type === 'eip712'
    ? executeEip712(run, account, fee, payer)
    : executeCosmos(run, account, fee, payer)
}
