import { encodeTx } from './signing.js'
import { throwIfAborted } from './async.js'
import { takeFresh } from './chainCache.js'
import { toPayerInfo } from './fee-mode.js'
import { buildTxRaw } from '../encoding/tx.js'
import { hexToBytes } from '../encoding/hex.js'
import { createContent, reserveSequence } from './run.js'
import { SequenceMismatchError } from '../errors/index.js'
import {
  createFee,
  adjustGas,
  simulateTxBytes,
  DEFAULT_GAS_LIMIT,
  DEFAULT_GAS_PRICE,
  fetchDynamicGasPrice,
  DEFAULT_TIMEOUT_BLOCKS,
  fetchLatestBlockHeight,
} from './gas.js'
import type { TxRun } from './run.js'
import type { Payer } from './fee-mode.js'
import type { SequenceReservation } from './sequence.js'
import type { TxFee, SimulateResult } from '../types/index.js'

const MAX_SIMULATION_RETRIES = 3

/**
 * Stands in for a key that is not known yet. The chain does not compare it to
 * the signer's address when simulating.
 */
export const PLACEHOLDER_PUB_KEY =
  '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

export const simulate = async (
  run: TxRun,
  fee: TxFee,
  payer?: Payer,
): Promise<SimulateResult> => {
  const { grpc, account, manager, network, request } = run
  const addresses = [account.address, ...(payer?.pubKey ? [payer.address] : [])]
  const expected = new Map<string, bigint>()

  for (let retries = MAX_SIMULATION_RETRIES; ; retries--) {
    const positions = await Promise.all(
      addresses.map(async (address) => {
        const reservation = await reserveSequence(run, address)

        return {
          ...reservation,
          sequence: expected.get(address) ?? reservation.sequence,
        }
      }),
    )
    const [signer, payerPosition] = positions
    const txBytes = buildTxRaw({
      signatures: positions.map(() => new Uint8Array()),
      ...encodeTx(account, createContent(run, fee), {
        sequence: signer?.sequence ?? 0n,
        pubKey: account.pubKey ?? hexToBytes(PLACEHOLDER_PUB_KEY),
        payer: toPayerInfo(payer, payerPosition),
      }),
    })

    try {
      return await simulateTxBytes(grpc, txBytes, request)
    } catch (error) {
      if (!(error instanceof SequenceMismatchError) || retries === 0) {
        throw error
      }

      const { expectedSequence } = error
      const stale = findStale(error, positions)

      if (!stale || expectedSequence === undefined) {
        throw error
      }

      expected.set(stale.address, expectedSequence)
      manager.observe(
        network.chainId,
        stale.address,
        stale.accountNumber,
        expectedSequence,
      )
    }
  }
}

/** The error does not name the account, so match it by sequence. */
export const findStale = (
  { gotSequence }: SequenceMismatchError,
  positions: readonly SequenceReservation[],
): SequenceReservation | undefined => {
  const matches = positions.filter(({ sequence }) => sequence === gotSequence)

  return matches.length === 1 ? matches[0] : undefined
}

const readHeight = async ({ grpc, cache, request }: TxRun): Promise<bigint> => {
  const readAt = Date.now()
  const value = await fetchLatestBlockHeight(grpc, request)

  cache.height = { value, readAt }

  return value
}

const canUseKnownHeight = ({ options: { timeoutBlocks } }: TxRun): boolean =>
  timeoutBlocks === undefined || timeoutBlocks >= DEFAULT_TIMEOUT_BLOCKS

export const resolveTimeoutHeight = async (run: TxRun): Promise<bigint> => {
  const { timeoutHeight, timeoutBlocks = DEFAULT_TIMEOUT_BLOCKS } = run.options

  if (timeoutHeight !== undefined) {
    return timeoutHeight
  }

  const known = canUseKnownHeight(run) ? takeFresh(run.cache.height) : undefined

  return (known ?? (await readHeight(run))) + BigInt(timeoutBlocks)
}

export const prepareTimeoutHeight = async (run: TxRun): Promise<void> => {
  if (
    run.options.timeoutHeight === undefined &&
    canUseKnownHeight(run) &&
    takeFresh(run.cache.height) === undefined
  ) {
    await readHeight(run)
  }
}

export const resolveGasPrice = async ({
  grpc,
  cache,
  request,
  options: { gas },
}: TxRun): Promise<bigint> => {
  const known = gas?.price ?? takeFresh(cache.gasPrice)

  if (known !== undefined) {
    return known
  }

  const readAt = Date.now()

  try {
    const value = await fetchDynamicGasPrice(grpc, request)

    cache.gasPrice = { value, readAt }

    return value
  } catch {
    throwIfAborted(request.signal)

    return DEFAULT_GAS_PRICE
  }
}

export const resolveGasLimit = async (
  run: TxRun,
  parties: Pick<TxFee, 'payer' | 'granter'>,
  payer?: Payer,
): Promise<bigint> => {
  const { gas } = run.options

  if (gas?.limit !== undefined) {
    return gas.limit
  }

  const fee = createFee(DEFAULT_GAS_LIMIT, DEFAULT_GAS_PRICE, parties)
  const { gasUsed } = await simulate(run, fee, payer)

  return adjustGas(gasUsed, gas?.adjustment)
}

export const resolveFee = async (
  run: TxRun,
  parties: Pick<TxFee, 'payer' | 'granter'>,
  payer?: Payer,
): Promise<TxFee> => {
  const [price, limit] = await Promise.all([
    resolveGasPrice(run),
    resolveGasLimit(run, parties, payer),
    prepareTimeoutHeight(run),
    reserveSequence(run, run.account.address),
  ])

  return createFee(limit, price, parties)
}
