import * as v from 'valibot'
import { toTpSlOrder } from './tpSlOrder.js'
import { RfqRefusedError } from './errors.js'
import { openTakerStream } from './takerStream.js'
import { findStreamSigner } from './takerSigner.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { assertSubscribeOptions } from '../actions/schemas.js'
import { createMarketIdSchema } from '../actions/trading/schemas.js'
import { validateInput, createAddressSchema } from '../extension/index.js'
import {
  sleep,
  notify,
  reconnectDelay,
  createAsyncSubscription,
} from '../transport/index.js'
import {
  invalid,
  SignerError,
  StreamError,
  TimeoutError,
  makeErrorGuard,
  TransportError,
  decodeResponse,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { TpSlOrder } from './tpSlOrder.js'
import type { RfqConfigOptions } from './config.js'
import type {
  Subscription,
  ClientContext,
  SubscribeOptions,
} from '../types/index.js'

export type SubscribeTpSlRequest = {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly trader?: string
  /** Defaults to all markets. */
  readonly marketId?: string
}

export type SubscribeTpSlOptions = RfqConfigOptions &
  Pick<
    SubscribeOptions,
    'signal' | 'onReconnect' | 'maxBufferSize' | 'maxReconnectAttempts'
  > & {
    /**
     * Asks the primary wallet to prove whose stream it is, when the server wants
     * that and the session was not authorized to with the feature `streamAuth`
     * of `prepareSetup`. It is asked again for every connection.
     */
    readonly authenticate?: boolean
  }

const createRequestSchema = () =>
  v.object({
    trader: v.optional(createAddressSchema()),
    marketId: v.optional(createMarketIdSchema()),
  })

export type SubscribeTpSlError =
  | SignerError
  | StreamError
  | TimeoutError
  | ValidationError
  | RfqRefusedError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | UnexpectedResponseError

export const SubscribeTpSlError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  StreamError,
  TimeoutError,
  ValidationError,
  RfqRefusedError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  UnexpectedResponseError,
)

const HEALTHY_CONNECTION_MS = 30_000

/**
 * Follows the take-profit and stop-loss orders of an account. Only sends
 * changes, so list the orders as well, also in `onReconnect`.
 *
 * @example
 * ```ts
 * for await (const { side, status } of subscribeTpSl(client)) {
 *   console.log(side, status)
 * }
 * ```
 *
 * @throws {@link SubscribeTpSlError}
 */
export const subscribeTpSl = (
  context: ClientContext,
  request: SubscribeTpSlRequest = {},
  options: SubscribeTpSlOptions = {},
): Subscription<TpSlOrder> => {
  const { trader, marketId } = validateInput(createRequestSchema(), request)

  assertSubscribeOptions(options)

  const {
    config,
    onReconnect,
    authenticate,
    maxReconnectAttempts = Infinity,
  } = options

  return createAsyncSubscription<TpSlOrder>(async (emit, signal) => {
    const own = await findOwnAddress(context, trader, signal)
    const taker = trader ?? own

    if (!taker) {
      throw invalid('trader', 'Pass `trader`, or attach a signer to the client')
    }

    const readUntilLost = async (): Promise<Error> => {
      const signer =
        own === taker
          ? await findStreamSigner(context, taker, {
              signal,
              config,
              authenticate,
            })
          : undefined

      return new Promise<Error>((resolve, reject) => {
        openTakerStream(context, {
          taker,
          signer,
          config,
          signal,
          wantsOrderUpdates: true,
          mustAuthenticate: signer && authenticate,
          onClose: (error) =>
            resolve(error ?? new StreamError('The stream was closed')),
          onMessage: ({ messageType, conditionalOrder }) => {
            const isForThis =
              messageType === 'conditional_order_update' &&
              conditionalOrder &&
              (!marketId || conditionalOrder.marketId === marketId)

            if (!isForThis) {
              return
            }

            try {
              emit(decodeResponse(() => toTpSlOrder(conditionalOrder)))
            } catch (error) {
              reject(error)
            }
          },
        }).catch((error) =>
          error instanceof TransportError ? resolve(error) : reject(error),
        )
      })
    }

    let attempt = 0

    while (!signal.aborted) {
      const openedAt = Date.now()
      const error = await readUntilLost()

      if (signal.aborted) {
        return
      }

      if (Date.now() - openedAt >= HEALTHY_CONNECTION_MS) {
        attempt = 0
      }

      const mustSignIn =
        error instanceof StreamError && error.code === 'authentication_required'

      if (mustSignIn || attempt >= maxReconnectAttempts) {
        throw error instanceof StreamError
          ? error
          : new StreamError(error.message, { cause: error })
      }

      await sleep(reconnectDelay(attempt, Math.random()), signal)
      attempt++

      if (!signal.aborted) {
        notify(onReconnect, attempt)
      }
    }
  }, options)
}

const findOwnAddress = async (
  context: ClientContext,
  trader: string | undefined,
  signal: AbortSignal,
): Promise<string | undefined> => {
  try {
    return await resolveSignerAddress(context, 'trader', signal)
  } catch (error) {
    if (trader) {
      return undefined
    }

    throw error
  }
}
