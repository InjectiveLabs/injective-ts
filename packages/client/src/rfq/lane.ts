import * as v from 'valibot'
import { resolveContract } from './config.js'
import { decodeResponse } from '../errors/index.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { fetchSmartContractState } from '../actions/wasm/index.js'
import type { RfqRequestOptions } from './service.js'
import type { TxReceipt, TransportContext } from '../types/index.js'

export type Lane = {
  readonly taker: string
  readonly marketId: string
  readonly subaccountNonce: number
}

/** Intents only count for the versions that they were signed for. */
export type LaneState = {
  readonly epoch: bigint
  readonly laneVersion: bigint
}

const createVersionSchema = () =>
  v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.toBigint())

const createStateSchema = () =>
  v.object({
    epoch: createVersionSchema(),
    lane_version: createVersionSchema(),
  })

export const fetchLaneState = async (
  context: TransportContext,
  { taker, marketId, subaccountNonce }: Lane,
  options?: RfqRequestOptions,
): Promise<LaneState> => {
  const answer = await fetchSmartContractState(
    context,
    {
      contract: resolveContract(
        context[CLIENT_INTERNAL].network,
        'rfq',
        options,
      ),
      query: {
        taker_intent_state: {
          taker,
          market_id: marketId,
          subaccount_nonce: subaccountNonce,
        },
      },
    },
    options,
  )
  const { epoch, lane_version: laneVersion } = decodeResponse(() =>
    v.parse(createStateSchema(), answer),
  )

  return { epoch, laneVersion }
}

export const readCancelledLaneVersion = (
  { events }: TxReceipt,
  { taker, marketId, subaccountNonce }: Lane,
): bigint | undefined => {
  for (const { type, attributes } of events) {
    const read = (name: string) =>
      attributes.find(({ key }) => key === name)?.value
    const version = read('lane_version')

    if (
      type === 'wasm-rfq-cancel-intent-lane' &&
      read('taker') === taker &&
      read('market_id') === marketId &&
      read('subaccount_nonce') === String(subaccountNonce) &&
      version !== undefined &&
      /^\d+$/.test(version)
    ) {
      return BigInt(version)
    }
  }

  return undefined
}
