import { RpcError } from '@protobuf-ts/runtime-rpc'

/**
 * protobuf-ts turns every fetch failure into `RpcError(message, 'INTERNAL')`,
 * which is indistinguishable from a server-sent INTERNAL status. The marker is
 * set at the fetch boundary, where we still see the original `TypeError`.
 */
const networkErrors = /*#__PURE__*/ new WeakSet<RpcError>()

export const isGrpcWebNetworkError = (error: unknown): boolean =>
  error instanceof RpcError && networkErrors.has(error)

const toNetworkError = (error: TypeError) => {
  const rpcError = new RpcError(error.message, 'INTERNAL')

  networkErrors.add(rpcError)

  return rpcError
}

const TIMEOUT_CAUSE_CODES = [
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
]

const isTimeout = (error: TypeError) =>
  TIMEOUT_CAUSE_CODES.includes(
    String((error as { cause?: { code?: unknown } }).cause?.code),
  )

export const withNetworkErrorMarker = (
  fetchFn?: typeof globalThis.fetch,
): typeof globalThis.fetch => {
  const baseFetch =
    fetchFn ?? ((...args) => globalThis.fetch(...(args as [any, any])))

  return async (input, init) => {
    try {
      return await baseFetch(input, init)
    } catch (e) {
      if (!(e instanceof TypeError) || isTimeout(e)) {
        throw e
      }

      throw toNetworkError(e)
    }
  }
}
