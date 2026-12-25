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
  test('dispatches GetCampaignStatus and preserves decimal INJ task progress', async () => {
    const expected = {
      accountAddress,
      swapBridge: {
        done: false,
        amount: '0.900719925474099312',
        required: '1',
      },
      stake: {
        done: true,
        amount: '1.000000000000000001',
        required: '1',
      },
      window: { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
      syncedUntil: '2026-12-02T00:00:00.123456789Z',
    }
    const unary = mockResponse(
      CampaignPb.GetCampaignStatusResponse.create(expected),
    )
    const signal = new AbortController().signal

    expect(
      await api.fetchCampaignStatus(accountAddress, { signal }),
    ).toStrictEqual(expected)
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

  test('preserves absent tasks, sync time, and open-ended windows', async () => {
    mockResponse(CampaignPb.GetCampaignStatusResponse.create())
    expect(await api.fetchCampaignStatus(accountAddress)).toStrictEqual({
      accountAddress: '',
      swapBridge: undefined,
      stake: undefined,
      window: undefined,
      syncedUntil: undefined,
    })

    mockResponse(
      CampaignPb.GetCampaignStatusResponse.create({
        window: { start: '2026-12-01T00:00:00Z' },
      }),
    )
    expect(
      (await api.fetchCampaignStatus(accountAddress)).window,
    ).toStrictEqual({
      start: '2026-12-01T00:00:00Z',
      end: undefined,
    })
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
