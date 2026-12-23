import {
  getDefaultStdFee,
  splitArrayToChunksThrow,
  DEFAULT_STD_FEE_BY_DENOM,
} from './light.js'
import {
  getDefaultStdFee as rootGetDefaultStdFee,
  splitArrayToChunksThrow as rootSplitArrayToChunksThrow,
  DEFAULT_STD_FEE_BY_DENOM as ROOT_DEFAULT_STD_FEE_BY_DENOM,
} from './index.js'

describe('light utils', () => {
  it('matches root fee constants helpers', () => {
    expect(getDefaultStdFee()).toEqual(rootGetDefaultStdFee())
    expect(DEFAULT_STD_FEE_BY_DENOM()).toEqual(ROOT_DEFAULT_STD_FEE_BY_DENOM())
    expect(DEFAULT_STD_FEE_BY_DENOM('usdt')).toEqual(
      ROOT_DEFAULT_STD_FEE_BY_DENOM('usdt'),
    )
  })

  it('matches root chunk size validation', () => {
    const array = [1, 2, 3]

    expect(() => splitArrayToChunksThrow({ array, chunkSize: 0 })).toThrow(
      'Invalid chunk size, must be a positive integer',
    )
    expect(() => splitArrayToChunksThrow({ array, chunkSize: 1.5 })).toThrow(
      'Invalid chunk size, must be a positive integer',
    )
    expect(() => rootSplitArrayToChunksThrow({ array, chunkSize: 0 })).toThrow(
      'Invalid chunk size, must be a positive integer',
    )
  })
})
