import { RpcError } from '@protobuf-ts/runtime-rpc'
import { vi, test, expect, describe, afterEach } from 'vitest'
import * as PortfolioPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_portfolio_service_pb'
import { PortfolioGrpcApi } from './PortfolioGrpcApi.js'

const api = new PortfolioGrpcApi('http://localhost:9090')
const address = 'inj1995xnrrtnmtdgjmx0g937vf28dwefhkhy6gy5e'

function mockResponse(
  response: PortfolioPb.BalanceResponse | PortfolioPb.LiveResponse,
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

describe('PortfolioGrpcApi', () => {
  test('dispatches Live and preserves the current balance without history', async () => {
    const unary = mockResponse(
      PortfolioPb.LiveResponse.create({
        status: 'ok',
        live: {
          t: 1797358403n,
          v: '156.047460',
          height: 9007199254740993n,
          priceAge: 0n,
        },
      }),
    )
    const signal = new AbortController().signal

    expect(await api.fetchLive({ address }, { signal })).toStrictEqual({
      status: 'ok',
      live: {
        t: '1797358403',
        v: '156.047460',
        dv: undefined,
        height: '9007199254740993',
        priceAge: '0',
      },
    })
    expect(unary).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Live' }),
      PortfolioPb.LiveRequest.create({ address }),
      expect.objectContaining({ abort: signal }),
    )
  })

  test('preserves an absent live balance for an excluded account', async () => {
    mockResponse(PortfolioPb.LiveResponse.create({ status: 'excluded' }))

    expect(await api.fetchLive({ address })).toStrictEqual({
      status: 'excluded',
      live: undefined,
    })
  })

  test('dispatches Balance and maps all history, coverage, and live fields losslessly', async () => {
    const point = {
      bank: '1.000000000000000001',
      bankUsdcAtOne: '2.000000000000000002',
      staking: '3.000000000000000003',
      unbonding: '4.000000000000000004',
      unpriced: 2,
    }
    const unary = mockResponse(
      PortfolioPb.BalanceResponse.create({
        t: [9007199254740993n, 9007199254740995n],
        v: ['5.000000000000000005', '6.000000000000000006'],
        dv: [point, point],
        coverageStart: 9007199254740991n,
        stakingCoverageStart: 9007199254740992n,
        resolution: '1d',
        status: 'future-status',
        live: {
          t: 9007199254740997n,
          v: '7.000000000000000007',
          dv: point,
          height: 9007199254740999n,
          priceAge: 9007199254740998n,
        },
      }),
    )
    const signal = new AbortController().signal

    expect(
      await api.fetchBalance({ address, period: '1M' }, { signal }),
    ).toStrictEqual({
      t: ['9007199254740993', '9007199254740995'],
      v: ['5.000000000000000005', '6.000000000000000006'],
      dv: [point, point],
      coverageStart: '9007199254740991',
      stakingCoverageStart: '9007199254740992',
      resolution: '1d',
      status: 'future-status',
      live: {
        t: '9007199254740997',
        v: '7.000000000000000007',
        dv: point,
        height: '9007199254740999',
        priceAge: '9007199254740998',
      },
    })
    expect(unary).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'Balance',
        service: expect.objectContaining({
          typeName: 'portfolio_service.PortfolioService',
        }),
      }),
      PortfolioPb.BalanceRequest.create({ address, period: '1M' }),
      expect.objectContaining({ abort: signal }),
    )
  })

  test('preserves omitted period, empty history, and absent live data', async () => {
    const unary = mockResponse(
      PortfolioPb.BalanceResponse.create({ status: 'excluded' }),
    )

    expect(await api.fetchBalance({ address })).toStrictEqual({
      t: [],
      v: [],
      dv: [],
      coverageStart: '0',
      stakingCoverageStart: '0',
      resolution: '',
      status: 'excluded',
      live: undefined,
    })
    expect(unary.mock.calls[0][1]).toStrictEqual(
      PortfolioPb.BalanceRequest.create({ address }),
    )
  })

  test('preserves live zero values without manufacturing a breakdown', async () => {
    mockResponse(PortfolioPb.BalanceResponse.create({ live: {} }))

    expect((await api.fetchBalance({ address })).live).toStrictEqual({
      t: '0',
      v: '',
      dv: undefined,
      height: '0',
      priceAge: '0',
    })
  })

  test('propagates not-found errors instead of returning empty balances', async () => {
    const unary = vi
      .spyOn(api.getTransport(), 'unary')
      .mockImplementation(() => {
        throw new RpcError('history unavailable', 'NOT_FOUND')
      })

    await expect(api.fetchBalance({ address })).rejects.toMatchObject({
      message: 'history unavailable',
      code: 5,
      contextModule: 'platform-services',
    })
    expect(unary).toHaveBeenCalledTimes(1)
  })

  test('does not dispatch a pre-aborted request', async () => {
    const unary = vi.spyOn(api.getTransport(), 'unary')

    await expect(
      api.fetchBalance({ address }, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(unary).not.toHaveBeenCalled()
  })
})
