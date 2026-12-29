import { BinaryReader } from '@protobuf-ts/runtime'
import type { RpcOptions } from '@protobuf-ts/runtime-rpc'
import type { BinaryReadOptions } from '@protobuf-ts/runtime'

export const LENIENT_TEXT: Partial<BinaryReadOptions> = {
  readerFactory: (bytes) =>
    new BinaryReader(bytes, new TextDecoder('utf-8', { ignoreBOM: true })),
}

/**
 * For calls whose answer has the log of a transaction, in which the chain puts
 * raw addresses. An option of the call, so that it reaches any transport.
 */
export const withLenientText = (options: RpcOptions): RpcOptions => ({
  ...options,
  binaryOptions: { ...options.binaryOptions, ...LENIENT_TEXT },
})
