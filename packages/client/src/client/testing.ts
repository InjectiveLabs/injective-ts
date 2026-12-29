import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { encodeProtoMsg } from '../encoding/encodeProtoMsg.js'
import type { IMessageType } from '@protobuf-ts/runtime'
import type { MethodInfo, ServiceInfo } from '@protobuf-ts/runtime-rpc'
import type { EncodedMsg } from '../types/index.js'
import type { RpcHandler } from '../actions/testing.js'

export type RpcHandlers = Record<string, RpcHandler>

/** A message that every kind of signer can sign, of an account to another. */
export const encodeTransfer = ({
  to,
  from,
  amount = '1',
  denom = 'inj',
}: {
  readonly to: string
  readonly from: string
  readonly amount?: string
  readonly denom?: string
}): EncodedMsg =>
  encodeProtoMsg({
    type: MsgSend,
    eip712V1FieldTypes: {},
    aminoType: 'cosmos-sdk/MsgSend',
    message: {
      toAddress: to,
      fromAddress: from,
      amount: [{ denom, amount }],
    },
  })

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
    const message = await handler(readRequest(I, body))

    return frame(
      0,
      message instanceof Uint8Array ? message : O.toBinary(O.create(message)),
    )
  }

  return async (input, init = {}) => {
    const { origin, pathname } = new URL(String(input))

    if (origin !== endpoint) {
      throw new Error(`Unexpected endpoint: ${origin}`)
    }

    onCall?.(pathname.split('/').at(-1)!, new Headers(init.headers))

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
