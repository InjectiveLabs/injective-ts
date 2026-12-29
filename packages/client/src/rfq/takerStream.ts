import { RfqRefusedError } from './errors.js'
import { StreamError } from '../errors/index.js'
import { openTakerSocket } from './takerSocket.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { abortable, withDeadline } from '../tx/async.js'
import { signTypedData } from '../actions/signer/index.js'
import { buildStreamChallengeTypedData } from './typedData.js'
import { resolveContract, resolveEndpoint } from './config.js'
import type {
  TakerChallenge,
  TakerAuthResult,
  TakerStreamResponse,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import type { RfqConfigOptions } from './config.js'
import type { TakerSocket } from './takerSocket.js'
import type {
  SignWith,
  ClientContext,
  SigningClientContext,
} from '../types/index.js'

const PATH = '/injective_rfq_rpc.InjectiveRfqRPC/TakerStream'
/** What the server says without closing the stream. */
const NOTICE = 'authentication_required_soon'
const AUTH_VERSION = 'v1'
export const DEFAULT_STREAM_TIMEOUT_MS = 10_000

export type TakerStreamParams = RfqConfigOptions & {
  readonly taker: string
  readonly signer?: {
    readonly context: SigningClientContext
    readonly signWith: SignWith
  }
  readonly mustAuthenticate?: boolean
  readonly wantsOrderUpdates?: boolean
  readonly signal?: AbortSignal
  readonly timeout?: number
  readonly onMessage: (message: TakerStreamResponse) => void
  readonly onClose: (error?: StreamError) => void
}

export type TakerStream = TakerSocket & {
  readonly isAuthenticated: boolean
}

type Deferred<T> = {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

export const createDeferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })

  promise.catch(() => undefined)

  return { promise, resolve, reject }
}

const buildUrl = (
  endpoint: string,
  { taker, signer, wantsOrderUpdates }: TakerStreamParams,
): string => {
  const query = new URLSearchParams({
    request_address: taker,
    ...(signer && { auth_version: AUTH_VERSION }),
    ...(wantsOrderUpdates && {
      subscribe_to_conditional_order_updates: 'true',
    }),
  })

  return `${endpoint.replace(/^http/, 'ws').replace(/\/+$/, '')}${PATH}?${query}`
}

export const openTakerStream = async (
  { [CLIENT_INTERNAL]: { network } }: ClientContext,
  params: TakerStreamParams,
): Promise<TakerStream> => {
  const {
    taker,
    signer,
    signal,
    config,
    onClose,
    onMessage,
    mustAuthenticate,
    timeout = DEFAULT_STREAM_TIMEOUT_MS,
  } = params
  const challenged = createDeferred<TakerChallenge | undefined>()
  const answered = createDeferred<TakerAuthResult>()
  let lastError: StreamError | undefined
  let isReady = false
  let closeReason: StreamError | undefined

  const socket = await openTakerSocket({
    signal,
    timeout,
    webSocket: config?.webSocket,
    url: buildUrl(resolveEndpoint(network, 'stream', { config }), params),
    onMessage: (message) => {
      const { error, challenge, authResult, messageType } = message

      if (messageType === 'challenge') {
        challenged.resolve(challenge)
      } else if (messageType === 'auth_result' && authResult) {
        // It also comes without a challenge, when there can be none.
        answered.resolve(authResult)
        challenged.resolve(undefined)
      } else if (
        messageType === 'error' &&
        error &&
        !error.id &&
        error.code !== NOTICE
      ) {
        lastError = new StreamError(error.message, { code: error.code })
      }

      onMessage(message)
    },
    onClose: (error) => {
      const reason = error && (lastError ?? error)

      closeReason = reason ?? new StreamError('The stream was closed')
      challenged.reject(closeReason)
      answered.reject(closeReason)

      if (isReady) {
        onClose(reason)
      }
    },
  })

  const authenticate = async (): Promise<boolean> => {
    if (!signer) {
      return false
    }

    const limits = { signal, timeout }
    const challenge = await withDeadline(challenged.promise, limits)

    if (challenge) {
      const { signature } = await abortable(
        signTypedData(
          signer.context,
          buildStreamChallengeTypedData(
            { ...challenge, taker },
            resolveContract(network, 'rfq', { config }),
          ),
          { signal, signWith: signer.signWith },
        ),
        signal,
      )

      socket.send({ messageType: 'auth', auth: { signature } })
    }

    const { code, message, authenticated } = await withDeadline(
      answered.promise,
      limits,
    )

    if (!authenticated && mustAuthenticate) {
      throw new RfqRefusedError(message || 'The signature was not accepted', {
        code,
      })
    }

    return authenticated
  }

  try {
    const isAuthenticated = await authenticate()

    if (closeReason) {
      throw closeReason
    }

    isReady = true

    return { ...socket, isAuthenticated }
  } catch (error) {
    socket.close()

    throw error
  }
}
