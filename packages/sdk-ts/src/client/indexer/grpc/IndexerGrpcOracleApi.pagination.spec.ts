import { vi, test, expect, describe, afterEach } from 'vitest'
import { IndexerGrpcOracleApi } from './IndexerGrpcOracleApi.js'

const api = new IndexerGrpcOracleApi('http://localhost:1')

const oracle = (symbol: string, oracleType = 'pythpro') => ({
  symbol,
  oracleType,
  baseSymbol: '',
  quoteSymbol: '',
  price: '1',
})

const requestOf = (spy: ReturnType<typeof vi.spyOn>, call = 0) =>
  spy.mock.calls[call][0] as Record<string, unknown>

describe('IndexerGrpcOracleApi oracle list pagination', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('sends all filters and the cursor', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValue({ oracles: [], next: [] })

    await api.fetchOracleListWithPagination({
      symbol: '1',
      oracleType: 'pythpro',
      perPage: 50,
      token: 'abc',
    })

    expect(requestOf(executeGrpcCall)).toEqual({
      symbol: '1',
      oracleType: 'pythpro',
      perPage: 50,
      token: 'abc',
    })
  })

  test('unset params keep proto defaults', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValue({ oracles: [], next: [] })

    await api.fetchOracleListWithPagination({ oracleType: 'pythpro' })
    await api.fetchOracleListWithPagination()

    expect(requestOf(executeGrpcCall, 0)).toEqual({
      symbol: '',
      oracleType: 'pythpro',
      perPage: 0,
      token: '',
    })
    expect(requestOf(executeGrpcCall, 1)).toEqual({
      symbol: '',
      oracleType: '',
      perPage: 0,
      token: '',
    })
  })

  test('clamps perPage to the indexer max of 200', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValue({ oracles: [], next: [] })

    await api.fetchOracleListWithPagination({ perPage: 1000 })
    await api.fetchAllOracles({ perPage: 500 })

    expect(requestOf(executeGrpcCall, 0).perPage).toBe(200)
    expect(requestOf(executeGrpcCall, 1).perPage).toBe(200)
  })

  test('returns next alongside mapped oracles', async () => {
    vi.spyOn(api as any, 'executeGrpcCall').mockResolvedValue({
      oracles: [oracle('1')],
      next: ['cursor-1'],
    })

    await expect(api.fetchOracleListWithPagination()).resolves.toEqual({
      oracles: [oracle('1')],
      next: ['cursor-1'],
    })
  })

  test('fetchOracleList stays backward compatible', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValue({ oracles: [oracle('1')], next: ['cursor-1'] })

    await expect(api.fetchOracleList()).resolves.toEqual([oracle('1')])
    expect(requestOf(executeGrpcCall)).toEqual({
      symbol: '',
      oracleType: '',
      perPage: 0,
      token: '',
    })
  })

  test('fetchAllOracles follows the cursor and keeps filters', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValueOnce({ oracles: [oracle('1')], next: ['page-2'] })
      .mockResolvedValueOnce({ oracles: [oracle('2')], next: [] })

    await expect(
      api.fetchAllOracles({ oracleType: 'pythpro' }),
    ).resolves.toEqual({ oracles: [oracle('1'), oracle('2')], next: [] })

    expect(executeGrpcCall).toHaveBeenCalledTimes(2)
    expect(requestOf(executeGrpcCall, 0)).toMatchObject({
      oracleType: 'pythpro',
      perPage: 200,
      token: '',
    })
    expect(requestOf(executeGrpcCall, 1)).toMatchObject({
      oracleType: 'pythpro',
      perPage: 200,
      token: 'page-2',
    })
  })

  test('passes options.signal through to executeGrpcCall', async () => {
    const executeGrpcCall = vi
      .spyOn(api as any, 'executeGrpcCall')
      .mockResolvedValue({ oracles: [], next: [] })
    const { signal } = new AbortController()

    await api.fetchOracleListWithPagination({}, { signal })
    await api.fetchAllOracles({}, { signal })

    expect(executeGrpcCall.mock.calls[0][2]).toEqual({ signal })
    expect(executeGrpcCall.mock.calls[1][2]).toEqual({ signal })
  })
})
