import type { IMessageType } from '@protobuf-ts/runtime'
import type { MethodInfo, ServiceInfo } from '@protobuf-ts/runtime-rpc'
import type { RpcHandler } from '../actions/testing.js'

export type RpcHandlers = Record<string, RpcHandler>

export type StreamHandler = (
  request: any,
  send: (message: object) => void,
  signal: AbortSignal | null | undefined,
) => void

class StatusError extends Error {
  readonly status: number

  constructor(
    status: number,
    message: string,
    readonly headers: Record<string, string>,
  ) {
    super(message)

    this.status = status
  }
}

export const fail =
  (
    status: number,
    message = 'failed',
    headers: Record<string, string> = {},
  ): RpcHandler =>
  () => {
    throw new StatusError(status, message, headers)
  }

const HEADERS = { 'content-type': 'application/grpc-web+proto' }

const frame = (type: number, data: Uint8Array): Buffer => {
  const header = Buffer.alloc(5)

  header.writeUInt8(type, 0)
  header.writeUInt32BE(data.length, 1)

  return Buffer.concat([header, data])
}

export const invalidateText = (encoded: Uint8Array): Uint8Array => {
  const bytes = Buffer.from(encoded)
  const start = bytes.indexOf('@@@@')

  if (start < 0) {
    throw new Error('Expected a text with @@@@')
  }

  return new Uint8Array(bytes.fill(0xff, start, start + 4))
}

const readRequest = (type: IMessageType<object>, body: string): object =>
  type.fromBinary(Buffer.from(body, 'base64').subarray(5))

export const createGrpcWebFetch = ({
  onCall,
  endpoint,
  handlers,
  services,
  streams = {},
}: {
  readonly endpoint: string
  readonly streams?: Record<string, StreamHandler>
  readonly handlers: RpcHandlers
  readonly services: readonly ServiceInfo[]
  readonly onCall?: (method: string, headers: Headers) => void
}): typeof globalThis.fetch => {
  const methods = new Map<string, MethodInfo>(
    services.flatMap(({ methods: infos, typeName }) =>
      infos.map((method) => [`/${typeName}/${method.name}`, method] as const),
    ),
  )

  const answer = async (path: string, body: string): Promise<Buffer> => {
    const method = methods.get(path)
    const handler = method && handlers[method.name]

    if (!handler) {
      throw new Error(`Unexpected call: ${path}`)
    }

    const { I, O } = method
    const message = await handler(readRequest(I, body))

    return frame(
      0,
      message instanceof Uint8Array ? message : O.toBinary(O.create(message)),
    )
  }

  const openStream = (
    { I, O }: MethodInfo,
    handler: StreamHandler,
    { body, signal }: RequestInit,
  ): Response =>
    new Response(
      new ReadableStream({
        start: (controller) => {
          signal?.addEventListener('abort', () =>
            controller.error(signal.reason),
          )
          handler(
            readRequest(I, String(body)),
            (message) =>
              controller.enqueue(frame(0, O.toBinary(O.create(message)))),
            signal,
          )
        },
      }),
      { headers: HEADERS },
    )

  return async (input, init = {}) => {
    const { origin, pathname } = new URL(String(input))

    if (origin !== endpoint) {
      throw new Error(`Unexpected endpoint: ${origin}`)
    }

    onCall?.(pathname.split('/').at(-1)!, new Headers(init.headers))

    const streamed = methods.get(pathname)
    const stream = streamed && streams[streamed.name]

    if (stream) {
      return openStream(streamed, stream, init)
    }

    try {
      const message = await answer(pathname, String(init.body))
      const trailer = frame(128, Buffer.from('grpc-status: 0\r\n'))

      return new Response(Buffer.concat([message, trailer]), {
        headers: HEADERS,
      })
    } catch (error) {
      if (!(error instanceof StatusError)) {
        throw error
      }

      return new Response(null, {
        headers: {
          ...HEADERS,
          ...error.headers,
          'grpc-message': encodeURIComponent(error.message),
          'grpc-status': String(error.status),
        },
      })
    }
  }
}
