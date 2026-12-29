import type { RpcTransport } from '@protobuf-ts/runtime-rpc'

export type Reading = {
  readonly value: bigint
  readonly readAt: number
}

export type ChainCache = {
  height?: Reading
  gasPrice?: Reading
}

const FRESHNESS_MS = 10_000

const caches = /* @__PURE__ */ new WeakMap<RpcTransport, ChainCache>()

const invalidations = /* @__PURE__ */ new Map<string, number>()

export const getChainCache = (grpc: RpcTransport): ChainCache => {
  const cache = caches.get(grpc) ?? {}

  caches.set(grpc, cache)

  return cache
}

export const takeFresh = (reading?: Reading): bigint | undefined =>
  reading && Date.now() - reading.readAt < FRESHNESS_MS
    ? reading.value
    : undefined

export const countInvalidation = (address: string): void => {
  invalidations.set(address, (invalidations.get(address) ?? 0) + 1)
}

export const watchInvalidation = (address: string): (() => boolean) => {
  const count = invalidations.get(address)

  return () => invalidations.get(address) !== count
}
