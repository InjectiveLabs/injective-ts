import { InjectiveRfqRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb.client'
import { listTpSl } from './listTpSl.js'
import { sleep } from '../transport/index.js'
import { resolveContract } from './config.js'
import { RfqRefusedError } from './errors.js'
import { throwIfAborted } from '../tx/async.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { TransportError } from '../errors/index.js'
import { isRefusal, writeToRfq, isDuplicate } from './service.js'
import { INTENT_VERSION, TAKER_NONCE_WINDOW_MS } from './typedData.js'
import type { ConditionalOrderInput } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import type { RfqRequestOptions } from './service.js'
import type { SignedTakerIntent } from './typedData.js'
import type { Hex, TransportContext } from '../types/index.js'

export type SignedIntent = {
  readonly intent: SignedTakerIntent
  readonly evmChainId: number
  readonly signature: Hex
}

export type TpSlSubmission =
  | { readonly status: 'placed' }
  | { readonly status: 'missing' | 'uncertain'; readonly error: unknown }

/** The server hears of a cancellation a few seconds after the chain. */
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000] as const

const LAST_LOOKUP_MS = 3_000
const LAST_LOOKUP_INTERVAL_MS = 500

const toWireOrder = (
  intent: SignedTakerIntent,
  chainId: string,
  contractAddress: string,
): ConditionalOrderInput => ({
  chainId,
  contractAddress,
  version: INTENT_VERSION,
  taker: intent.taker,
  epoch: intent.epoch,
  rfqId: intent.rfqId,
  marketId: intent.marketId,
  subaccountNonce: intent.subaccountNonce,
  laneVersion: intent.laneVersion,
  deadlineMs: intent.deadlineMs,
  direction: intent.direction,
  quantity: intent.quantity,
  margin: '0',
  worstPrice: intent.worstPrice,
  minTotalFillQuantity: intent.minFillQuantity,
  triggerType: `mark_price_${intent.triggerKind}`,
  triggerPrice: intent.triggerPrice,
  // Empty fields are not sent, so these stay unset.
  unfilledAction: '',
  cid: intent.cid ?? '',
  allowedRelayer: '',
  takerNonceTimeWindowMs: TAKER_NONCE_WINDOW_MS,
})

const isListed = async (
  context: TransportContext,
  { rfqId, taker, marketId }: SignedTakerIntent,
  options?: RfqRequestOptions,
): Promise<boolean | undefined> => {
  try {
    const { items } = await listTpSl(
      context,
      { marketId, trader: taker },
      options,
    ).firstPage()

    return items.some((order) => order.rfqId === rfqId)
  } catch {
    return undefined
  }
}

const findOrder = async (
  context: TransportContext,
  intent: SignedTakerIntent,
  { config, headers }: RfqRequestOptions,
  hasAnswered: boolean,
): Promise<TpSlSubmission['status']> => {
  const end = Date.now() + LAST_LOOKUP_MS

  for (;;) {
    const isPlaced = await isListed(context, intent, {
      config,
      headers,
      retries: 0,
      timeout: Math.max(end - Date.now(), LAST_LOOKUP_INTERVAL_MS),
    })

    if (isPlaced) {
      return 'placed'
    }

    if (Date.now() >= end || (hasAnswered && isPlaced === false)) {
      return isPlaced === false ? 'missing' : 'uncertain'
    }

    await sleep(LAST_LOOKUP_INTERVAL_MS)
  }
}

export const submitTpSl = async (
  context: TransportContext,
  { intent, signature, evmChainId }: SignedIntent,
  options: RfqRequestOptions = {},
): Promise<TpSlSubmission> => {
  const { network } = context[CLIENT_INTERNAL]
  const order = toWireOrder(
    intent,
    network.chainId,
    resolveContract(network, 'rfq', options),
  )

  let mayHaveIt = false
  let hasAnswered = true

  try {
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(options.signal)

      try {
        await writeToRfq(
          context,
          {
            endpoint: 'service',
            service: InjectiveRfqRPCClient,
            call: (service, rpcOptions) =>
              service.createConditionalOrder(
                {
                  order,
                  signature,
                  signMode: 'v2',
                  evmChainId: BigInt(evmChainId),
                },
                rpcOptions,
              ),
          },
          options,
        )

        return { status: 'placed' }
      } catch (error) {
        hasAnswered = isRefusal(error) || isDuplicate(error)

        if (isRefusal(error)) {
          throw new RfqRefusedError(error.message, {
            cause: error,
            code: error.code,
          })
        }

        mayHaveIt = true

        if (!(error instanceof TransportError)) {
          throw error
        }

        throwIfAborted(options.signal)

        if (await isListed(context, intent, options)) {
          return { status: 'placed' }
        }

        const delay = RETRY_DELAYS_MS[attempt]

        if (delay === undefined) {
          throw isDuplicate(error)
            ? new RfqRefusedError(
                'The server still has other orders for the market, which can ' +
                  'be those of another subaccount',
                { cause: error, code: 'ALREADY_EXISTS' },
              )
            : error
        }

        await sleep(delay, options.signal)
      }
    }
  } catch (error) {
    const status = mayHaveIt
      ? await findOrder(context, intent, options, hasAnswered)
      : 'missing'

    return status === 'placed' ? { status } : { status, error }
  }
}
