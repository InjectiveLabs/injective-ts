import { INJ_DENOM } from '@injectivelabs/utils'
import { mockFactory } from '@injectivelabs/utils/test-utils'
import { Network, getNetworkEndpoints } from '@injectivelabs/networks'
import * as InjectiveArchiverRpcPb from '@injectivelabs/indexer-proto-ts-v2/generated/injective_archiver_rpc_pb'
import { IndexerGrpcArchiverApi } from './IndexerGrpcArchiverApi.js'
import { IndexerGrpcArchiverTransformer } from '../transformers/index.js'

const account = mockFactory.injectiveAddress
const resolution = '1D'
const startDate = '1622505600'
const endDate = '1625097600'
const limit = 10
const endpoints = getNetworkEndpoints(Network.MainnetSentry)
const indexerGrpcArchiverApi = new IndexerGrpcArchiverApi(endpoints.indexer)

describe('IndexerGrpcArchiverApi.fetchAccountFirstSeen offline', () => {
  test.each([true, false])(
    'preserves exact=%s and timestamp precision',
    (exact) => {
      const response = InjectiveArchiverRpcPb.AccountFirstSeenResponse.create({
        account,
        firstSeen: '2026-10-01T00:00:00.123456789Z',
        exact,
      })

      expect(
        IndexerGrpcArchiverTransformer.grpcAccountFirstSeenResponseToAccountFirstSeen(
          response,
        ),
      ).toStrictEqual({
        account,
        firstSeen: '2026-10-01T00:00:00.123456789Z',
        exact,
      })
    },
  )

  test('dispatches AccountFirstSeen and forwards request options', async () => {
    const api = new IndexerGrpcArchiverApi('https://localhost')
    const response = InjectiveArchiverRpcPb.AccountFirstSeenResponse.create({
      account,
      firstSeen: '2026-10-01T00:00:00Z',
      exact: true,
    })
    const transport = api.getTransport()
    const unary = vi
      .spyOn(transport, 'unary')
      .mockReturnValue(
        Promise.resolve({ response }) as unknown as ReturnType<
          typeof transport.unary
        >,
      )
    const executeGrpcCall = vi.spyOn(api as any, 'executeGrpcCall')
    const options = { signal: new AbortController().signal }

    await expect(
      api.fetchAccountFirstSeen(account, options),
    ).resolves.toStrictEqual({
      account,
      firstSeen: response.firstSeen,
      exact: true,
    })
    expect(executeGrpcCall).toHaveBeenCalledWith(
      InjectiveArchiverRpcPb.AccountFirstSeenRequest.create({ account }),
      expect.any(Function),
      options,
    )
    expect(unary).toHaveBeenCalledOnce()
    expect(unary).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'AccountFirstSeen',
        service: expect.objectContaining({
          typeName: 'injective_archiver_rpc.InjectiveArchiverRPC',
        }),
      }),
      InjectiveArchiverRpcPb.AccountFirstSeenRequest.create({ account }),
      expect.any(Object),
    )
  })

  test('propagates RPC failures instead of returning empty history', async () => {
    const api = new IndexerGrpcArchiverApi('https://localhost')
    const error = new Error('account not found')
    vi.spyOn(api as any, 'executeGrpcCall').mockRejectedValue(error)

    await expect(api.fetchAccountFirstSeen(account)).rejects.toBe(error)
  })

  test('rejects an aborted request before dispatch', async () => {
    const api = new IndexerGrpcArchiverApi('https://localhost')
    const executeGrpcCall = vi.spyOn(api as any, 'executeGrpcCall')
    const controller = new AbortController()
    controller.abort()

    await expect(
      api.fetchAccountFirstSeen(account, { signal: controller.signal }),
    ).rejects.toBeDefined()
    expect(executeGrpcCall).not.toHaveBeenCalled()
  })
})

describe('IndexerGrpcArchiverApi', () => {
  test('fetchHistoricalBalance', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchHistoricalBalance({
        account,
        resolution,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcHistoricalBalanceResponseToHistoricalBalances
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchHistoricalBalance => ' +
          (e as any).message,
      )
    }
  })

  test('fetchHistoricalRpnl', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchHistoricalRpnl({
        account,
        resolution,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcHistoricalRPNLResponseToHistoricalRPNL
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchHistoricalRpnl => ' + (e as any).message,
      )
    }
  })

  test('fetchHistoricalVolumes', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchHistoricalVolumes({
        account,
        resolution,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcHistoricalVolumesResponseToHistoricalVolumes
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchHistoricalVolumes => ' +
          (e as any).message,
      )
    }
  })

  test('fetchPnlLeaderboard', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchPnlLeaderboard({
        limit,
        endDate,
        account,
        startDate,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcPnlLeaderboardResponseToPnlLeaderboard
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchPnlLeaderboard => ' + (e as any).message,
      )
    }
  })

  test('fetchVolLeaderboard', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchVolLeaderboard({
        limit,
        endDate,
        account,
        startDate,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcVolLeaderboardResponseToVolLeaderboard
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchVolLeaderboard => ' + (e as any).message,
      )
    }
  })

  test('fetchPnlLeaderboardFixedResolution', async () => {
    try {
      const response =
        await indexerGrpcArchiverApi.fetchPnlLeaderboardFixedResolution({
          limit,
          account,
          resolution,
        })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcPnlLeaderboardFixedResolutionResponseToPnlLeaderboard
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchPnlLeaderboardFixedResolution => ' +
          (e as any).message,
      )
    }
  })

  test('fetchVolLeaderboardFixedResolution', async () => {
    try {
      const response =
        await indexerGrpcArchiverApi.fetchVolLeaderboardFixedResolution({
          limit,
          account,
          resolution,
        })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcVolLeaderboardFixedResolutionResponseToVolLeaderboard
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchVolLeaderboardFixedResolution => ' +
          (e as any).message,
      )
    }
  })

  test('fetchDenomHolders', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchDenomHolders({
        denom: INJ_DENOM,
        limit,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcDenomHoldersResponseToDenomHolders
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchDenomHolders => ' + (e as any).message,
      )
    }
  })

  test('fetchAccountStats', async () => {
    try {
      const response = await indexerGrpcArchiverApi.fetchAccountStats({
        account,
      })

      expect(response).toBeDefined()
      expect(response).toEqual(
        expect.objectContaining<
          ReturnType<
            typeof IndexerGrpcArchiverTransformer.grpcAccountStatsResponseToAccountStats
          >
        >(response),
      )
    } catch (e) {
      console.error(
        'IndexerGrpcArchiverApi.fetchAccountStats => ' + (e as any).message,
      )
    }
  })
})
