import { RpcError } from '@protobuf-ts/runtime-rpc'
import { vi, test, expect, describe, afterEach } from 'vitest'
import * as PricesPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_prices_service_pb'
import { PricesGrpcApi } from './PricesGrpcApi.js'

const api = new PricesGrpcApi('http://localhost:9090')
const network = 'mainnet'
const denoms = ['inj', 'unpriced-denom']
const time = 9007199254740993n

function mockResponse(
  response:
    | PricesPb.PriceAtResponse
    | PricesPb.PricesAtResponse
    | PricesPb.PriceHistoryResponse,
) {
  const transport = api.getTransport()
  return vi
    .spyOn(transport, 'unary')
    .mockReturnValue(
      Promise.resolve({ response }) as unknown as ReturnType<
        typeof transport.unary
      >,
    )
}

afterEach(() => vi.restoreAllMocks())

describe('PricesGrpcApi', () => {
  test('dispatches PriceHistory and preserves close alignment and cache policy', async () => {
    const params = { network, denoms: ['inj'], period: '1D' }
    const series = [{ denom: 'inj', prices: ['0.000000000000000001', ''] }]
    const unary = mockResponse(
      PricesPb.PriceHistoryResponse.create({
        times: [time, time + 1n],
        series,
        cacheControl: 'public, max-age=60',
      }),
    )
    const signal = new AbortController().signal

    expect(await api.fetchPriceHistory(params, { signal })).toStrictEqual({
      times: ['9007199254740993', '9007199254740994'],
      series,
      cacheControl: 'public, max-age=60',
    })
    expect(unary).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'PriceHistory' }),
      PricesPb.PriceHistoryRequest.create(params),
      expect.objectContaining({ abort: signal }),
    )
  })

  test.each(['PriceAt', 'LatestPrices'] as const)(
    'dispatches %s and preserves price precision and omitted denoms',
    async (method) => {
      const unary = mockResponse(
        PricesPb.PriceAtResponse.create({
          prices: [
            {
              denom: 'inj',
              price: '12.123456789012345678901',
              source: 'coingecko',
              kind: 'live',
              timestampMs: time,
            },
          ],
        }),
      )
      const signal = new AbortController().signal
      const result =
        method === 'PriceAt'
          ? await api.fetchPriceAt({ network, denoms, time }, { signal })
          : await api.fetchLatestPrices({ network, denoms }, { signal })

      expect(result).toStrictEqual({
        prices: [
          {
            denom: 'inj',
            price: '12.123456789012345678901',
            source: 'coingecko',
            kind: 'live',
            timestampMs: time.toString(),
          },
        ],
      })
      expect(unary).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          name: method,
          service: expect.objectContaining({
            typeName: 'prices_service.PricesService',
          }),
        }),
        method === 'PriceAt'
          ? PricesPb.PriceAtRequest.create({ network, denoms, time })
          : PricesPb.LatestPricesRequest.create({ network, denoms }),
        expect.objectContaining({ abort: signal }),
      )
    },
  )

  test('dispatches PricesAt without changing close alignment or unpriced empty strings', async () => {
    const series = [{ denom: 'inj', prices: ['0.000000000000000001', '', '0'] }]
    const times = [time, time + 1n, time + 2n]
    const unary = mockResponse(PricesPb.PricesAtResponse.create({ series }))
    const signal = new AbortController().signal

    expect(
      await api.fetchPricesAt({ network, denoms, times }, { signal }),
    ).toStrictEqual({ series })
    expect(unary).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'PricesAt' }),
      PricesPb.PricesAtRequest.create({ network, denoms, times }),
      expect.objectContaining({ abort: signal }),
    )
  })

  test('preserves empty results without inventing zero prices', async () => {
    mockResponse(PricesPb.PriceAtResponse.create())
    expect(
      await api.fetchPriceAt({ network, denoms: [], time: 0n }),
    ).toStrictEqual({ prices: [] })
    expect(await api.fetchLatestPrices({ network, denoms })).toStrictEqual({
      prices: [],
    })

    mockResponse(PricesPb.PricesAtResponse.create())
    expect(
      await api.fetchPricesAt({ network, denoms, times: [] }),
    ).toStrictEqual({ series: [] })
  })

  test('propagates invalid-argument errors instead of returning empty series', async () => {
    const unary = vi
      .spyOn(api.getTransport(), 'unary')
      .mockImplementation(() => {
        throw new RpcError('invalid times', 'INVALID_ARGUMENT')
      })

    await expect(
      api.fetchPricesAt({ network, denoms, times: [time, 0n] }),
    ).rejects.toMatchObject({
      message: 'invalid times',
      code: 3,
      contextModule: 'platform-services',
    })
    expect(unary).toHaveBeenCalledTimes(1)
  })

  test('does not dispatch any pre-aborted price requests', async () => {
    const unary = vi.spyOn(api.getTransport(), 'unary')
    const options = { signal: AbortSignal.abort() }

    await expect(
      api.fetchPriceAt({ network, denoms, time }, options),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(
      api.fetchPricesAt({ network, denoms, times: [time] }, options),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(
      api.fetchLatestPrices({ network, denoms }, options),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(unary).not.toHaveBeenCalled()
  })
})
