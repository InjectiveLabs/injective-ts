import type * as PlatformServicesPricesPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_prices_service_pb'
import type * as PlatformServicesPositionsPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_positions_service_pb'
import type * as PlatformServicesPortfolioPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_portfolio_service_pb'
import type * as PlatformServicesArchiverPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_injective_archiver_rpc_pb'
import type * as PlatformServicesCampaignPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_injone_campaign_service_pb'
import type * as PlatformServicesChartsPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_charts_trading_view_service_pb'
import type * as PlatformServicesCompetitionPb from '@injectivelabs/platform-services-proto-ts-v2/generated/goagen_api_tc_competition_service_pb'
import type {
  PlatformServicesPosition,
  PlatformServicesDailyPNL,
  PlatformServicesRpnlResponse,
  PlatformServicesPositionTrade,
  PlatformServicesMarketHistory,
  PlatformServicesPortfolioLive,
  PlatformServicesPortfolioPoint,
  PlatformServicesPricesResponse,
  PlatformServicesHistoricalRpnl,
  PlatformServicesBalanceResponse,
  PlatformServicesHistoricalTrade,
  PlatformServicesPricesAtResponse,
  PlatformServicesHistoricalBalance,
  PlatformServicesSpotMarketSummary,
  PlatformServicesArchiverPriceLevel,
  PlatformServicesCompetitionInvitee,
  PlatformServicesPriceHistoryResponse,
  PlatformServicesAccountPositionStats,
  PlatformServicesArchiverAccountStats,
  PlatformServicesPortfolioLiveResponse,
  PlatformServicesListPositionsResponse,
  PlatformServicesHistoricalDetailedPnl,
  PlatformServicesCampaignStatusResponse,
  PlatformServicesGetAccountCountResponse,
  PlatformServicesListAccountTagsResponse,
  PlatformServicesPortfolioBalanceResponse,
  PlatformServicesHistoricalTradesResponse,
  PlatformServicesHistoricalDetailedBalance,
  PlatformServicesCompetitionTraderResponse,
  PlatformServicesListAccountTradesResponse,
  PlatformServicesGetAccountDailyPNLResponse,
  PlatformServicesListPositionTradesResponse,
  PlatformServicesCurrentCompetitionResponse,
  PlatformServicesCompetitionReferrerResponse,
  PlatformServicesListAccountPositionStatsResponse,
  PlatformServicesArchiverListAccountStatsResponse,
  PlatformServicesListCompetitionReferrerInviteesResponse,
} from '../types/index.js'

export class PlatformServicesGrpcInjoneCampaignTransformer {
  static grpcCampaignStatusToCampaignStatus(
    response: PlatformServicesCampaignPb.GetCampaignStatusResponse,
  ): PlatformServicesCampaignStatusResponse {
    return {
      accountAddress: response.accountAddress,
      swapBridge: response.swapBridge
        ? {
            done: response.swapBridge.done,
            amount: response.swapBridge.amount,
            required: response.swapBridge.required,
          }
        : undefined,
      stake: response.stake
        ? {
            done: response.stake.done,
            amount: response.stake.amount,
            required: response.stake.required,
          }
        : undefined,
      window: response.window
        ? { start: response.window.start, end: response.window.end }
        : undefined,
      syncedUntil: response.syncedUntil,
    }
  }
}

export class PlatformServicesGrpcPortfolioTransformer {
  static grpcPortfolioPointToPortfolioPoint(
    point: PlatformServicesPortfolioPb.PortfolioPoint,
  ): PlatformServicesPortfolioPoint {
    return {
      bank: point.bank,
      bankUsdcAtOne: point.bankUsdcAtOne,
      staking: point.staking,
      unbonding: point.unbonding,
      unpriced: point.unpriced,
    }
  }

  static grpcLiveToLive(
    response: PlatformServicesPortfolioPb.LiveResponse,
  ): PlatformServicesPortfolioLiveResponse {
    return {
      status: response.status,
      live: response.live
        ? PlatformServicesGrpcPortfolioTransformer.grpcPortfolioLiveToPortfolioLive(
            response.live,
          )
        : undefined,
    }
  }

  private static grpcPortfolioLiveToPortfolioLive(
    live: PlatformServicesPortfolioPb.PortfolioLive,
  ): PlatformServicesPortfolioLive {
    return {
      t: live.t.toString(),
      v: live.v,
      dv: live.dv
        ? PlatformServicesGrpcPortfolioTransformer.grpcPortfolioPointToPortfolioPoint(
            live.dv,
          )
        : undefined,
      height: live.height.toString(),
      priceAge: live.priceAge.toString(),
    }
  }

  static grpcBalanceToBalance(
    response: PlatformServicesPortfolioPb.BalanceResponse,
  ): PlatformServicesPortfolioBalanceResponse {
    return {
      t: response.t.map((time) => time.toString()),
      v: response.v,
      dv: response.dv.map(
        PlatformServicesGrpcPortfolioTransformer.grpcPortfolioPointToPortfolioPoint,
      ),
      coverageStart: response.coverageStart.toString(),
      resolution: response.resolution,
      ...PlatformServicesGrpcPortfolioTransformer.grpcLiveToLive(response),
      stakingCoverageStart: response.stakingCoverageStart.toString(),
    }
  }
}

export class PlatformServicesGrpcPricesTransformer {
  static grpcPricesToPrices(
    response:
      | PlatformServicesPricesPb.PriceAtResponse
      | PlatformServicesPricesPb.LatestPricesResponse,
  ): PlatformServicesPricesResponse {
    return {
      prices: response.prices.map((price) => ({
        denom: price.denom,
        price: price.price,
        source: price.source,
        kind: price.kind,
        timestampMs: price.timestampMs.toString(),
      })),
    }
  }

  static grpcPricesAtToPricesAt(
    response: PlatformServicesPricesPb.PricesAtResponse,
  ): PlatformServicesPricesAtResponse {
    return {
      series: response.series.map((series) => ({
        denom: series.denom,
        prices: series.prices,
      })),
    }
  }

  static grpcPriceHistoryToPriceHistory(
    response: PlatformServicesPricesPb.PriceHistoryResponse,
  ): PlatformServicesPriceHistoryResponse {
    return {
      ...PlatformServicesGrpcPricesTransformer.grpcPricesAtToPricesAt(response),
      times: response.times.map((time) => time.toString()),
      cacheControl: response.cacheControl,
    }
  }
}

export class PlatformServicesGrpcCompetitionTransformer {
  static grpcGetCurrentCompetitionToCurrentCompetition(
    response: PlatformServicesCompetitionPb.GetCurrentCompetitionResponse,
  ): PlatformServicesCurrentCompetitionResponse {
    return {
      id: response.id.toString(),
      title: response.title,
      start: response.start,
      end: response.end,
      status: response.status,
      final: response.final,
      minEntryVolumeUsd: response.minEntryVolumeUsd,
      roiMin: response.roiMin,
    }
  }

  static grpcGetCompetitionTraderToCompetitionTrader(
    response: PlatformServicesCompetitionPb.GetCompetitionTraderResponse,
  ): PlatformServicesCompetitionTraderResponse {
    return {
      competitionId: response.competitionId.toString(),
      accountAddress: response.accountAddress,
      referred: response.referred,
      participating: response.participating,
      referrerCode: response.referrerCode,
      volumeUsd: response.volumeUsd,
      volumeRank: response.volumeRank?.toString(),
      entered: response.entered,
      roi: response.roi,
      roiRank: response.roiRank?.toString(),
      roiQualified: response.roiQualified,
    }
  }

  static grpcGetCompetitionReferrerToCompetitionReferrer(
    response: PlatformServicesCompetitionPb.GetCompetitionReferrerResponse,
  ): PlatformServicesCompetitionReferrerResponse {
    return {
      competitionId: response.competitionId.toString(),
      accountAddress: response.accountAddress,
      codes: response.codes,
      inviteesTotal: response.inviteesTotal.toString(),
      inviteesEntered: response.inviteesEntered.toString(),
      inviteesClose: response.inviteesClose.toString(),
    }
  }

  static grpcCompetitionInviteeToCompetitionInvitee(
    invitee: PlatformServicesCompetitionPb.CompetitionInvitee,
  ): PlatformServicesCompetitionInvitee {
    return {
      accountAddress: invitee.accountAddress,
      volumeUsd: invitee.volumeUsd,
      entered: invitee.entered,
    }
  }

  static grpcListCompetitionReferrerInviteesToListCompetitionReferrerInvitees(
    response: PlatformServicesCompetitionPb.ListCompetitionReferrerInviteesResponse,
  ): PlatformServicesListCompetitionReferrerInviteesResponse {
    return {
      invitees: response.invitees.map(
        PlatformServicesGrpcCompetitionTransformer.grpcCompetitionInviteeToCompetitionInvitee,
      ),
    }
  }
}

export class PlatformServicesGrpcPositionsTransformer {
  static grpcPositionToPosition(
    position: PlatformServicesPositionsPb.Position,
  ): PlatformServicesPosition {
    return {
      id: position.id,
      pnl: position.pnl,
      pnlUsd: position.pnlUsd,
      fees: position.fees,
      side: position.side,
      state: position.state,
      funding: position.funding,
      quantity: position.quantity,
      marketId: position.marketId,
      openedAt: position.openedAt,
      closedAt: position.closedAt,
      exitPrice: position.exitPrice,
      updatedAt: position.updatedAt,
      sideAtOpen: position.sideAtOpen,
      finalMargin: position.finalMargin,
      maxQuantity: position.maxQuantity,
      minQuantity: position.minQuantity,
      closeReason: position.closeReason,
      subaccountId: position.subaccountId,
      initialMargin: position.initialMargin,
      avgEntryPrice: position.avgEntryPrice,
      accountAddress: position.accountAddress,
      liquidationAdjustment: position.liquidationAdjustment,
      totalTrades: position.totalTrades.toString(),
      openedHeight: position.openedHeight.toString(),
      closedHeight: position.closedHeight?.toString(),
      updatedHeight: position.updatedHeight.toString(),
      numOfBuyTrades: position.numOfBuyTrades.toString(),
      numOfSellTrades: position.numOfSellTrades.toString(),
      durationInSeconds: position.durationInSeconds.toString(),
    }
  }

  static grpcListPositionsToListPositions(
    response: PlatformServicesPositionsPb.ListPositionsResponse,
  ): PlatformServicesListPositionsResponse {
    return {
      nextToken: response.nextToken,
      positions: response.positions.map((position) =>
        PlatformServicesGrpcPositionsTransformer.grpcPositionToPosition(
          position,
        ),
      ),
    }
  }

  static grpcPositionTradeToPositionTrade(
    trade: PlatformServicesPositionsPb.PositionTrade,
  ): PlatformServicesPositionTrade {
    return {
      pnl: trade.pnl,
      pnlUsd: trade.pnlUsd,
      amount: trade.amount,
      funding: trade.funding,
      timestamp: trade.timestamp,
      eventType: trade.eventType,
      // Optional in the API, but always set
      isBuy: trade.isBuy!,
      marketId: trade.marketId!,
      positionId: trade.positionId,
      executionPrice: trade.executionPrice,
      liquidationAdjustment: trade.liquidationAdjustment,
    }
  }

  static grpcListPositionTradesToListPositionTrades(
    response: PlatformServicesPositionsPb.ListPositionTradesResponse,
  ): PlatformServicesListPositionTradesResponse {
    return {
      nextToken: response.nextToken,
      trades: response.trades.map((trade) =>
        PlatformServicesGrpcPositionsTransformer.grpcPositionTradeToPositionTrade(
          trade,
        ),
      ),
    }
  }

  static grpcListAccountTradesToListAccountTrades(
    response: PlatformServicesPositionsPb.ListAccountTradesResponse,
  ): PlatformServicesListAccountTradesResponse {
    return {
      nextToken: response.nextToken,
      trades: response.trades.map((trade) =>
        PlatformServicesGrpcPositionsTransformer.grpcPositionTradeToPositionTrade(
          trade,
        ),
      ),
    }
  }

  static grpcAccountPositionStatsToAccountPositionStats(
    stats: PlatformServicesPositionsPb.AccountPositionStats,
  ): PlatformServicesAccountPositionStats {
    return {
      pnl: stats.pnl,
      pnlUsd: stats.pnlUsd,
      tags: stats.tags,
      winRate: stats.winRate,
      leverage: stats.leverage,
      rank: stats.rank?.toString(),
      wins: stats.wins.toString(),
      totalVolume: stats.totalVolume,
      maxDrawdown: stats.maxDrawdown,
      equityCurve: stats.equityCurve,
      losses: stats.losses.toString(),
      pnlPercentage: stats.pnlPercentage,
      accountAddress: stats.accountAddress,
      tradeCount: stats.tradeCount.toString(),
      closedPositions: stats.closedPositions.toString(),
      avgHoldDurationInSeconds: stats.avgHoldDurationInSeconds.toString(),
    }
  }

  static grpcGetAccountPositionStatsToAccountPositionStats(
    response: PlatformServicesPositionsPb.GetAccountPositionStatsResponse,
  ): PlatformServicesAccountPositionStats {
    return {
      pnl: response.pnl,
      pnlUsd: response.pnlUsd,
      tags: response.tags,
      winRate: response.winRate,
      leverage: response.leverage,
      rank: response.rank?.toString(),
      wins: response.wins.toString(),
      totalVolume: response.totalVolume,
      maxDrawdown: response.maxDrawdown,
      equityCurve: response.equityCurve,
      losses: response.losses.toString(),
      pnlPercentage: response.pnlPercentage,
      accountAddress: response.accountAddress,
      tradeCount: response.tradeCount.toString(),
      closedPositions: response.closedPositions.toString(),
      avgHoldDurationInSeconds: response.avgHoldDurationInSeconds.toString(),
    }
  }

  static grpcListAccountTagsToListAccountTags(
    response: PlatformServicesPositionsPb.ListAccountTagsResponse,
  ): PlatformServicesListAccountTagsResponse {
    return {
      tags: response.tags,
    }
  }

  static grpcGetAccountCountToGetAccountCount(
    response: PlatformServicesPositionsPb.GetAccountCountResponse,
  ): PlatformServicesGetAccountCountResponse {
    return {
      totalAccounts: response.totalAccounts.toString(),
    }
  }

  static grpcDailyPNLToDailyPNL(
    dailyPnl: PlatformServicesPositionsPb.DailyPNL,
  ): PlatformServicesDailyPNL {
    return {
      date: dailyPnl.date,
      pnl: dailyPnl.pnl,
      pnlUsd: dailyPnl.pnlUsd,
    }
  }

  static grpcGetAccountDailyPNLToGetAccountDailyPNL(
    response: PlatformServicesPositionsPb.GetAccountDailyPNLResponse,
  ): PlatformServicesGetAccountDailyPNLResponse {
    return {
      accountAddress: response.accountAddress,
      dailyPnl: response.dailyPnl.map((dailyPnl) =>
        PlatformServicesGrpcPositionsTransformer.grpcDailyPNLToDailyPNL(
          dailyPnl,
        ),
      ),
    }
  }

  static grpcListAccountPositionStatsToListAccountPositionStats(
    response: PlatformServicesPositionsPb.ListAccountPositionStatsResponse,
  ): PlatformServicesListAccountPositionStatsResponse {
    return {
      nextToken: response.nextToken,
      accounts: response.accounts.map((account) =>
        PlatformServicesGrpcPositionsTransformer.grpcAccountPositionStatsToAccountPositionStats(
          account,
        ),
      ),
    }
  }
}

export class PlatformServicesGrpcChartsTransformer {
  static grpcMarketHistoryToMarketHistory(
    response:
      | PlatformServicesChartsPb.DerivativeMarketHistoryResponse
      | PlatformServicesChartsPb.SpotMarketHistoryResponse,
  ): PlatformServicesMarketHistory {
    return {
      s: response.s,
      t: response.t,
      o: response.o,
      h: response.h,
      l: response.l,
      c: response.c,
      v: response.v,
    }
  }

  static grpcMarketSummaryToMarketSummary(
    summary:
      | PlatformServicesChartsPb.MarketSummaryResp
      | PlatformServicesChartsPb.SpotMarketSummaryResponse,
  ): PlatformServicesSpotMarketSummary {
    return {
      open: summary.open,
      high: summary.high,
      low: summary.low,
      volume: summary.volume,
      price: summary.price,
      change: summary.change,
      marketId: summary.marketId,
    }
  }
}

export class PlatformServicesGrpcArchiverTransformer {
  static grpcHistoricalDetailedBalanceToHistoricalDetailedBalance(
    balance: PlatformServicesArchiverPb.HistoricalDetailedBalance,
  ): PlatformServicesHistoricalDetailedBalance {
    return {
      spot: balance.spot,
      perp: balance.perp,
      staking: balance.staking,
    }
  }

  static grpcHistoricalBalanceToHistoricalBalance(
    balance: PlatformServicesArchiverPb.HistoricalBalance,
  ): PlatformServicesHistoricalBalance {
    return {
      t: balance.t,
      v: balance.v,
      dv: balance.dv.map(
        PlatformServicesGrpcArchiverTransformer.grpcHistoricalDetailedBalanceToHistoricalDetailedBalance,
      ),
    }
  }

  static grpcBalanceToBalance(
    response: PlatformServicesArchiverPb.BalanceResponse,
  ): PlatformServicesBalanceResponse {
    return {
      historicalBalance: response.historicalBalance
        ? PlatformServicesGrpcArchiverTransformer.grpcHistoricalBalanceToHistoricalBalance(
            response.historicalBalance,
          )
        : undefined,
    }
  }

  static grpcAccountStatsToAccountStats(
    response: PlatformServicesArchiverPb.AccountStatsResponse,
  ): PlatformServicesArchiverAccountStats {
    return {
      pnl: response.pnl,
      stake: response.stake,
      volume: response.volume,
      account: response.account,
      maxDrawdown: response.maxDrawdown,
      maxDrawdownPercentage: response.maxDrawdownPercentage,
    }
  }

  static grpcListAccountStatsToListAccountStats(
    response: PlatformServicesArchiverPb.ListAccountStatsResponse,
  ): PlatformServicesArchiverListAccountStatsResponse {
    return {
      stats: response.stats.map(
        PlatformServicesGrpcArchiverTransformer.grpcAccountStatsToAccountStats,
      ),
      nextToken: response.nextToken,
    }
  }

  static grpcHistoricalDetailedPnlToHistoricalDetailedPnl(
    pnl: PlatformServicesArchiverPb.HistoricalDetailedPNL,
  ): PlatformServicesHistoricalDetailedPnl {
    return {
      rpnl: pnl.rpnl,
      upnl: pnl.upnl,
    }
  }

  static grpcHistoricalRpnlToHistoricalRpnl(
    rpnl: PlatformServicesArchiverPb.HistoricalRPNL,
  ): PlatformServicesHistoricalRpnl {
    return {
      t: rpnl.t,
      v: rpnl.v,
      dv: rpnl.dv.map(
        PlatformServicesGrpcArchiverTransformer.grpcHistoricalDetailedPnlToHistoricalDetailedPnl,
      ),
    }
  }

  static grpcRpnlToRpnl(
    response: PlatformServicesArchiverPb.RpnlResponse,
  ): PlatformServicesRpnlResponse {
    return {
      historicalRpnl: response.historicalRpnl
        ? PlatformServicesGrpcArchiverTransformer.grpcHistoricalRpnlToHistoricalRpnl(
            response.historicalRpnl,
          )
        : undefined,
    }
  }

  static grpcPriceLevelToPriceLevel(
    price: PlatformServicesArchiverPb.PriceLevel,
  ): PlatformServicesArchiverPriceLevel {
    return {
      price: price.price,
      quantity: price.quantity,
      timestamp: price.timestamp.toString(),
    }
  }

  static grpcHistoricalTradeToHistoricalTrade(
    trade: PlatformServicesArchiverPb.HistoricalTrade,
  ): PlatformServicesHistoricalTrade {
    return {
      cid: trade.cid,
      fee: trade.fee,
      flags: trade.flags,
      account: trade.account,
      tradeId: trade.tradeId,
      marketId: trade.marketId,
      usdValue: trade.usdValue,
      fundingRate: trade.fundingRate,
      marketType: trade.marketType,
      executionSide: trade.executionSide,
      feeRecipient: trade.feeRecipient,
      subaccountId: trade.subaccountId,
      tradeDirection: trade.tradeDirection,
      executionType: trade.executionType,
      executedAt: trade.executedAt.toString(),
      executedHeight: trade.executedHeight.toString(),
      price: trade.price
        ? PlatformServicesGrpcArchiverTransformer.grpcPriceLevelToPriceLevel(
            trade.price,
          )
        : undefined,
    }
  }

  static grpcHistoricalTradesToHistoricalTrades(
    response: PlatformServicesArchiverPb.HistoricalTradesResponse,
  ): PlatformServicesHistoricalTradesResponse {
    return {
      next: response.next,
      lastHeight: response.lastHeight.toString(),
      lastTime: response.lastTime.toString(),
      trades: response.trades.map(
        PlatformServicesGrpcArchiverTransformer.grpcHistoricalTradeToHistoricalTrade,
      ),
    }
  }
}
