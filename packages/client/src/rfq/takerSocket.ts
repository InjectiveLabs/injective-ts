import {
  TakerStreamResponse,
  TakerStreamStreamingRequest,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import { throwIfAborted } from '../tx/async.js'
import { invalid, StreamError, TimeoutError } from '../errors/index.js'
import type { RfqWebSocketConstructor } from './config.js'

export type TakerSocket = {
  send(message: Partial<TakerStreamStreamingRequest>): void
  close(): void
}

export type TakerSocketParams = {
  readonly url: string
  readonly webSocket?: RfqWebSocketConstructor
  readonly timeout: number
  readonly signal?: AbortSignal
  readonly onMessage: (message: TakerStreamResponse) => void
  readonly onClose: (error?: StreamError) => void
}

const PROTOCOL = 'grpc-ws'
const HEADER_LENGTH = 5
const TRAILER_FLAG = 0x80
/** The server disconnects after 30 seconds without one. */
const PING_INTERVAL_MS = 5_000
/** It answers pings, so a silent connection is a lost one. */
const SILENCE_LIMIT_MS = 20_000

const encodeFrame = (
  message: Partial<TakerStreamStreamingRequest>,
): ArrayBuffer => {
  const payload = TakerStreamStreamingRequest.toBinary(
    TakerStreamStreamingRequest.create(message),
  )
  const frame = new Uint8Array(HEADER_LENGTH + payload.length)

  new DataView(frame.buffer).setUint32(1, payload.length)
  frame.set(payload, HEADER_LENGTH)

  return frame.buffer
}

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(left.length + right.length)

  joined.set(left)
  joined.set(right, left.length)

  return joined
}

type Frame = { readonly isTrailer: boolean; readonly payload: Uint8Array }

/** One WebSocket message doesn't have to hold exactly one frame. */
const createFrameReader = () => {
  let rest = new Uint8Array()

  return (data: ArrayBuffer | Uint8Array): Frame[] => {
    const frames: Frame[] = []

    rest = concat(
      rest,
      data instanceof Uint8Array ? data : new Uint8Array(data),
    ) as typeof rest

    while (rest.length >= HEADER_LENGTH) {
      const length = new DataView(rest.buffer, rest.byteOffset).getUint32(1)
      const end = HEADER_LENGTH + length

      if (rest.length < end) {
        break
      }

      frames.push({
        payload: rest.subarray(HEADER_LENGTH, end),
        isTrailer: (rest[0]! & TRAILER_FLAG) !== 0,
      })
      rest = rest.subarray(end)
    }

    return frames
  }
}

/** The last status that the server gives, unless it only sent headers. */
const readTrailerError = (payload: Uint8Array): StreamError | undefined => {
  const text = new TextDecoder().decode(payload)
  const status = /^grpc-status:\s*(\d+)/im.exec(text)?.[1]

  if (status === undefined) {
    return undefined
  }

  const message = /^grpc-message:\s*(.+)$/im.exec(text)?.[1]?.trim()

  return new StreamError(message || 'The server closed the stream', {
    code: Number(status),
  })
}

export const openTakerSocket = ({
  url,
  signal,
  timeout,
  onClose,
  onMessage,
  webSocket = globalThis.WebSocket,
}: TakerSocketParams): Promise<TakerSocket> => {
  throwIfAborted(signal)

  if (!webSocket) {
    throw invalid(
      'webSocket',
      'This runtime has no `WebSocket`. Pass one to `rfq({ webSocket })`',
    )
  }

  return new Promise((resolve, reject) => {
    const socket = new webSocket(url, PROTOCOL)
    const readFrames = createFrameReader()
    let isOpen = false
    let hasEnded = false
    let lastMessageAt = Date.now()
    let pingTimer: ReturnType<typeof setInterval> | undefined

    const end = (error?: Error) => {
      if (hasEnded) {
        return
      }

      hasEnded = true
      clearTimeout(connectTimer)
      clearInterval(pingTimer)
      signal?.removeEventListener('abort', onAbort)
      socket.close()

      if (!isOpen) {
        reject(error ?? new StreamError('The stream was closed'))
      } else {
        onClose(error instanceof StreamError ? error : undefined)
      }
    }

    const onAbort = () => {
      try {
        throwIfAborted(signal)
      } catch (error) {
        end(error as Error)
      }
    }

    const send = (message: Partial<TakerStreamStreamingRequest>) => {
      if (hasEnded) {
        return
      }

      try {
        socket.send(encodeFrame(message))
      } catch (error) {
        end(new StreamError('The stream was lost', { cause: error }))
      }
    }

    const ping = () => {
      if (Date.now() - lastMessageAt > SILENCE_LIMIT_MS) {
        end(new StreamError('The server stopped answering'))
      } else {
        send({ messageType: 'ping' })
      }
    }

    const connectTimer = setTimeout(
      () =>
        end(
          new TimeoutError(`The stream did not open within ${timeout}ms`, {
            code: 'DEADLINE_EXCEEDED',
          }),
        ),
      timeout,
    )

    signal?.addEventListener('abort', onAbort, { once: true })
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('open', () => {
      if (hasEnded) {
        return
      }

      isOpen = true
      lastMessageAt = Date.now()
      clearTimeout(connectTimer)
      pingTimer = setInterval(ping, PING_INTERVAL_MS)
      resolve({ send, close: () => end() })
    })
    socket.addEventListener('close', () =>
      end(new StreamError('The server closed the stream')),
    )
    socket.addEventListener('error', (event) =>
      end(
        new StreamError('The stream could not be used', {
          cause: event?.error ?? event,
        }),
      ),
    )
    socket.addEventListener('message', ({ data }) => {
      lastMessageAt = Date.now()

      try {
        for (const { payload, isTrailer } of readFrames(data)) {
          if (hasEnded) {
            return
          }

          if (!isTrailer) {
            onMessage(TakerStreamResponse.fromBinary(payload))
            continue
          }

          const error = readTrailerError(payload)

          if (error) {
            end(error)
          }
        }
      } catch (error) {
        end(
          new StreamError('The server sent something unknown', {
            cause: error,
          }),
        )
      }
    })
  })
}
