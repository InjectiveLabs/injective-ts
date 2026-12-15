import { RpcError } from '@protobuf-ts/runtime-rpc'
import { vi, test, expect, describe, afterEach } from 'vitest'
import * as CampaignPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_injone_campaign_service_pb'
import { InjoneCampaignGrpcApi } from './InjoneCampaignGrpcApi.js'

const api = new InjoneCampaignGrpcApi('http://localhost:9090')
const accountAddress = 'inj1995xnrrtnmtdgjmx0g937vf28dwefhkhy6gy5e'

function mockResponse(response: CampaignPb.GetCampaignStatusResponse) {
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

describe('InjoneCampaignGrpcApi', () => {
  test('dispatches GetCampaignStatus and preserves every task and source field', async () => {
    const response = CampaignPb.GetCampaignStatusResponse.create({
      accountAddress,
      eligible: false,
      task1: {
        done: true,
        source: 'bridge',
        txHash: 'tx-hash',
        token: 'inj',
        amount: '900719925474099312345678901',
        completedAt: '2026-12-01T00:00:00.123456789Z',
      },
      task2: {
        done: true,
        staked: '1000000000000000001',
        required: '1000000000000000000',
      },
      window: { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
      sources: [
        { source: 'bridge', syncedUntil: '2026-12-02T00:00:00Z' },
        { source: 'staking' },
      ],
    })
    const unary = mockResponse(response)
    const signal = new AbortController().signal

    expect(
      await api.fetchCampaignStatus(accountAddress, { signal }),
    ).toStrictEqual({
      ...response,
      sources: [
        { source: 'bridge', syncedUntil: '2026-12-02T00:00:00Z' },
        { source: 'staking', syncedUntil: undefined },
      ],
    })
    expect(unary).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'GetCampaignStatus',
        service: expect.objectContaining({
          typeName: 'injone_campaign_service.InjoneCampaignService',
        }),
      }),
      CampaignPb.GetCampaignStatusRequest.create({ accountAddress }),
      expect.objectContaining({ abort: signal }),
    )
  })

  test('keeps absent tasks, windows, and optional inflow details absent', async () => {
    mockResponse(CampaignPb.GetCampaignStatusResponse.create())
    expect(await api.fetchCampaignStatus(accountAddress)).toStrictEqual({
      accountAddress: '',
      eligible: false,
      task1: undefined,
      task2: undefined,
      window: undefined,
      sources: [],
    })

    mockResponse(
      CampaignPb.GetCampaignStatusResponse.create({ task1: { done: false } }),
    )
    expect((await api.fetchCampaignStatus(accountAddress)).task1).toStrictEqual(
      {
        done: false,
        source: undefined,
        txHash: undefined,
        token: undefined,
        amount: undefined,
        completedAt: undefined,
      },
    )
  })

  test('propagates invalid-argument errors using existing gRPC handling', async () => {
    const unary = vi
      .spyOn(api.getTransport(), 'unary')
      .mockImplementation(() => {
        throw new RpcError('invalid account', 'INVALID_ARGUMENT')
      })

    await expect(api.fetchCampaignStatus('invalid')).rejects.toMatchObject({
      message: 'invalid account',
      code: 3,
      contextModule: 'platform-services',
    })
    expect(unary).toHaveBeenCalledTimes(1)
  })

  test('does not dispatch a pre-aborted request', async () => {
    const unary = vi.spyOn(api.getTransport(), 'unary')
    const signal = AbortSignal.abort()

    await expect(
      api.fetchCampaignStatus(accountAddress, { signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(unary).not.toHaveBeenCalled()
  })
})
