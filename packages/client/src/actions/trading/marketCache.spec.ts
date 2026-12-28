import { it, vi, expect, describe } from 'vitest'
import { withDeadline } from '../../tx/async.js'
import { catchError, createTestChain } from '../testing.js'
import { createMarketCache, normalizeKnownMarketItems } from './marketCache.js'
import {
  invalid,
  ValidationError,
  GrpcTransportError,
} from '../../errors/index.js'
import type { MarketItem } from './marketCache.js'
import type { RequestOptions } from '../../types/index.js'

const createCache = (...known: string[]) => {
  const { reader } = createTestChain()
  const fetchMarket = vi.fn(
    async (
      _context: unknown,
      { marketId }: MarketItem,
      _options?: RequestOptions,
    ): Promise<MarketItem | undefined> =>
      known.includes(marketId) ? { marketId } : undefined,
  )
  const fetchMarkets = vi.fn(async (): Promise<readonly MarketItem[]> =>
    known.map((marketId) => ({ marketId })),
  )
  const markets = createMarketCache<MarketItem>({
    kind: 'spot',
    fetchMarket,
    fetchMarkets,
  })

  return {
    reader,
    markets,
    fetchMarket,
    fetchMarkets,
    normalize: (...marketIds: string[]) =>
      normalizeKnownMarketItems(reader, {
        markets,
        items: marketIds.map((marketId) => ({ marketId })),
        normalize: ({ marketId }) => marketId,
      }),
  }
}

describe('the market cache', () => {
  it('looks an unknown market up once, until it is invalidated', async () => {
    const { reader, markets, fetchMarket } = createCache()

    expect(
      await Promise.all([
        markets.find(reader, 'unknown'),
        markets.find(reader, 'unknown'),
      ]),
    ).toEqual([undefined, undefined])
    expect(await markets.find(reader, 'unknown')).toBeUndefined()
    await expect(markets.get(reader, 'unknown')).rejects.toThrow(
      ValidationError,
    )
    await expect(markets.get(reader, 'unknown')).rejects.toThrow(
      'Unknown spot market unknown',
    )
    expect(fetchMarket).toHaveBeenCalledTimes(1)

    markets.invalidate(reader, ['unknown'])
    fetchMarket.mockResolvedValueOnce({ marketId: 'unknown' })
    expect(await markets.get(reader, 'unknown')).toEqual({
      marketId: 'unknown',
    })
    expect(await markets.get(reader, 'unknown')).toBeDefined()
    expect(fetchMarket).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['times out', () => ({ timeout: 5 }), { name: 'TimeoutError' }],
    [
      'aborts',
      () => ({ signal: AbortSignal.timeout(5) }),
      { code: 'CANCELLED' },
    ],
  ])(
    'shares a lookup that goes on when one caller %s',
    async (_name, createOptions, expected) => {
      const { reader, markets, fetchMarket } = createCache()
      const { promise, resolve } = Promise.withResolvers<MarketItem>()

      fetchMarket.mockImplementationOnce((_context, _request, options = {}) =>
        withDeadline(promise, options),
      )

      const impatient = catchError(() =>
        markets.get(reader, 'known', createOptions()),
      )
      const patient = markets.get(reader, 'known')

      expect(await impatient).toMatchObject(expected)
      resolve({ marketId: 'known' })
      expect(await patient).toEqual({ marketId: 'known' })
      expect(fetchMarket).toHaveBeenCalledTimes(1)
    },
  )

  it('does not remember a failed request', async () => {
    const { reader, markets, fetchMarket } = createCache('known')

    fetchMarket.mockRejectedValueOnce(
      new GrpcTransportError('down', { code: 'UNAVAILABLE' }),
    )

    await expect(markets.find(reader, 'known')).rejects.toThrow(
      GrpcTransportError,
    )
    expect(await markets.find(reader, 'known')).toEqual({ marketId: 'known' })
    expect(fetchMarket).toHaveBeenCalledTimes(2)
  })

  it('leaves out items of an unknown market with one lookup', async () => {
    const { normalize, fetchMarket, fetchMarkets } = createCache('a', 'b')

    expect(await normalize('a', 'unknown', 'b')).toEqual(['a', 'b'])
    expect(await normalize('unknown', 'a', 'b')).toEqual(['a', 'b'])
    expect(fetchMarkets).toHaveBeenCalledTimes(1)
    expect(fetchMarket.mock.calls.map(([, request]) => request)).toEqual([
      { marketId: 'unknown' },
    ])
  })

  it('replaces a cached miss when preload loads the newly listed market', async () => {
    const { reader, markets, fetchMarkets } = createCache('a', 'b')

    expect(await markets.find(reader, 'new')).toBeUndefined()

    fetchMarkets.mockResolvedValueOnce([
      { marketId: 'a' },
      { marketId: 'b' },
      { marketId: 'new' },
    ])

    await markets.preload(reader, ['a', 'b', 'new'])
    expect(await markets.get(reader, 'new')).toEqual({ marketId: 'new' })
  })

  it('turns a malformed market id into undefined in find, but throws in get', async () => {
    const { reader, markets, fetchMarket } = createCache()

    fetchMarket.mockRejectedValue(invalid('marketId', 'Bad market id'))

    expect(await markets.find(reader, 'not-a-hash')).toBeUndefined()
    await expect(markets.get(reader, 'not-a-hash')).rejects.toThrow(
      'Bad market id',
    )
  })
})
