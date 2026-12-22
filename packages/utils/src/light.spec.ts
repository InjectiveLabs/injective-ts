import {
  Status,
  StatusType,
  capitalize,
  toPascalCase,
  snakeToPascal,
  getDefaultStdFee,
  formatWalletAddress,
  splitArrayToChunksThrow,
  DEFAULT_STD_FEE_BY_DENOM,
} from './light.js'
import {
  Status as RootStatus,
  StatusType as RootStatusType,
  capitalize as rootCapitalize,
  toPascalCase as rootToPascalCase,
  snakeToPascal as rootSnakeToPascal,
  getDefaultStdFee as rootGetDefaultStdFee,
  formatWalletAddress as rootFormatWalletAddress,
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

  it('re-exports the root Status, StatusType and formatters (same objects)', () => {
    expect(Status).toBe(RootStatus)
    expect(StatusType).toBe(RootStatusType)
    expect(capitalize).toBe(rootCapitalize)
    expect(toPascalCase).toBe(rootToPascalCase)
    expect(snakeToPascal).toBe(rootSnakeToPascal)
    expect(formatWalletAddress).toBe(rootFormatWalletAddress)
  })

  it('keeps its own fee helpers and their serialised key order', () => {
    expect(JSON.stringify(getDefaultStdFee())).toBe(
      '{"amount":[{"denom":"inj","amount":"64000000000000"}],"gas":"400000","payer":"","granter":"","feePayer":""}',
    )
    expect(JSON.stringify(rootGetDefaultStdFee())).toBe(
      '{"amount":[{"amount":"64000000000000","denom":"inj"}],"gas":"400000","payer":"","granter":"","feePayer":""}',
    )
    expect(JSON.stringify(DEFAULT_STD_FEE_BY_DENOM('usdt'))).toBe(
      JSON.stringify(ROOT_DEFAULT_STD_FEE_BY_DENOM('usdt')),
    )
  })
})
