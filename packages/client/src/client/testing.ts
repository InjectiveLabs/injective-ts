import type { MethodInfo, ServiceInfo } from '@protobuf-ts/runtime-rpc'
import type { RpcHandler } from '../actions/testing.js'

export type RpcHandlers = Record<string, RpcHandler>

class StatusError extends Error {
  readonly status: number

  constructor(status: number) {
    super('failed')

    this.status = status
  }
}

export const fail =
  (status: number): RpcHandler =>
  () => {
    throw new StatusError(status)
  }

const frame = (type: number, data: Uint8Array): Buffer => {
  const header = Buffer.alloc(5)

  header.writeUInt8(type, 0)
  header.writeUInt32BE(data.length, 1)

  return Buffer.concat([header, data])
}

export const createGrpcWebFetch = ({
  onCall,
  endpoint,
  handlers,
  services,
}: {
  readonly endpoint: string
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
    const request = I.fromBinary(Buffer.from(body, 'base64').subarray(5))

    return frame(0, O.toBinary(O.create(await handler(request))))
  }

  return async (input, init) => {
    const { origin, pathname } = new URL(String(input))

    if (origin !== endpoint) {
      throw new Error(`Unexpected endpoint: ${origin}`)
    }

    onCall?.(pathname.split('/').at(-1)!, new Headers(init?.headers))

    const headers = { 'content-type': 'application/grpc-web+proto' }

    try {
      const message = await answer(pathname, String(init?.body))
      const trailer = frame(128, Buffer.from('grpc-status: 0\r\n'))

      return new Response(Buffer.concat([message, trailer]), { headers })
    } catch (error) {
      if (!(error instanceof StatusError)) {
        throw error
      }

      return new Response(null, {
        headers: {
          ...headers,
          'grpc-message': error.message,
          'grpc-status': String(error.status),
        },
      })
    }
  }
}
