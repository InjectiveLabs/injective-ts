import { resolveCoins } from '../bank/coins.js'
import type { CoinInput } from '../bank/coins.js'
import type {
  Coin,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export const resolveFunds = (
  context: TransportContext,
  funds: readonly CoinInput[],
  options?: RequestOptions,
): Promise<readonly Coin[]> => resolveCoins(context, funds, 'funds', options)
