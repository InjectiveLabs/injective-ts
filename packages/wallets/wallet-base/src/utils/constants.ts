import { toBigNumber } from '@injectivelabs/utils'
import type { BigNumber } from '@injectivelabs/utils'

export const GWEI_IN_WEI: BigNumber = /*#__PURE__*/ toBigNumber(1000000000)
export const TIP_IN_GWEI: BigNumber =
  /*#__PURE__*/ toBigNumber(2).times(GWEI_IN_WEI)

export {
  DEFAULT_ADDRESS_SEARCH_LIMIT,
  DEFAULT_BASE_DERIVATION_PATH,
  DEFAULT_NUM_ADDRESSES_TO_FETCH,
} from '../runtime-light.js'
