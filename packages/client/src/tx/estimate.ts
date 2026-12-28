import { encodeTx } from './signing.js'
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
const PLACEHOLDER_PUB_KEY =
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

export const resolveTimeoutHeight = async ({
  grpc,
  request,
  options: { timeoutHeight },
}: TxRun): Promise<bigint> =>
  timeoutHeight ??
  (await fetchLatestBlockHeight(grpc, request)) + DEFAULT_TIMEOUT_BLOCKS

export const resolveGasPrice = async ({
  grpc,
  request,
  options: { gas },
}: TxRun): Promise<bigint> => gas?.price ?? fetchDynamicGasPrice(grpc, request)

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
