import { isNotFound } from '../../tx/run.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { ValidationError } from '../../errors/index.js'
import { fetchDenomMetadata } from './fetchDenomMetadata.js'
import { abortable, throwIfAborted } from '../../tx/async.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { RequestOptions, TransportContext } from '../../types/index.js'

const INJ_DENOM = 'inj'
const INJ_DECIMALS = 18

const decimalsByTransport = /* @__PURE__ */ new WeakMap<
  RpcTransport,
  Map<string, Promise<number>>
>()

const unknownDecimals = (denom: string, cause?: unknown): ValidationError =>
  new ValidationError(
    `The decimals of ${denom} are unknown. Pass \`decimals\`, or an amount in ` +
      'base units with `raw: true`',
    { cause },
  )

const loadDecimals = async (
  context: TransportContext,
  denom: string,
  options: RequestOptions,
): Promise<number> => {
  try {
    const { decimals } = await fetchDenomMetadata(context, { denom }, options)

    if (decimals === undefined) {
      throw unknownDecimals(denom)
    }

    return decimals
  } catch (error) {
    throw isNotFound(error) ? unknownDecimals(denom, error) : error
  }
}

export const fetchDenomDecimals = async (
  context: TransportContext,
  denom: string,
  { signal, ...options }: RequestOptions = {},
): Promise<number> => {
  if (denom === INJ_DENOM) {
    return INJ_DECIMALS
  }

  throwIfAborted(signal)

  const { grpc } = context[CLIENT_INTERNAL].transports
  const cache =
    decimalsByTransport.get(grpc) ?? new Map<string, Promise<number>>()
  const cached = cache.get(denom)

  decimalsByTransport.set(grpc, cache)

  if (cached) {
    return abortable(cached, signal)
  }

  const loading = loadDecimals(context, denom, options)

  cache.set(denom, loading)
  loading.catch(() => cache.delete(denom))

  return abortable(loading, signal)
}
