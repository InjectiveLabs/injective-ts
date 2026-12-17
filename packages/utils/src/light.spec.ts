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
  it('matches root status exports', () => {
    expect(StatusType).toEqual(RootStatusType)
    expect(Object.keys(StatusType)).toEqual(Object.keys(RootStatusType))

    const status = new Status()
    const rootStatus = new RootStatus()

    expect(status.get()).toBe(rootStatus.get())

    status.setLoading()
    rootStatus.setLoading()

    expect(status.get()).toBe(rootStatus.get())
    expect(status.isLoading()).toBe(rootStatus.isLoading())

    status.toggle()
    rootStatus.toggle()

    expect(status.get()).toBe(rootStatus.get())
  })

  it('matches root fee constants helpers', () => {
    expect(getDefaultStdFee()).toEqual(rootGetDefaultStdFee())
    expect(DEFAULT_STD_FEE_BY_DENOM()).toEqual(ROOT_DEFAULT_STD_FEE_BY_DENOM())
    expect(DEFAULT_STD_FEE_BY_DENOM('usdt')).toEqual(
      ROOT_DEFAULT_STD_FEE_BY_DENOM('usdt'),
    )
  })

  it('matches root formatter helpers', () => {
    const address = 'inj14au322k9munkmx5wrchz9q30juf5wjgz2cfqku'

    expect(formatWalletAddress(address)).toBe(rootFormatWalletAddress(address))
    expect(toPascalCase('hello_world-test')).toBe(
      rootToPascalCase('hello_world-test'),
    )
    expect(snakeToPascal('foo_bar/baz_qux')).toBe(
      rootSnakeToPascal('foo_bar/baz_qux'),
    )
    expect(capitalize('injective')).toBe(rootCapitalize('injective'))
    expect(capitalize('')).toBe(rootCapitalize(''))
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

  it('shares the root Status class and StatusType object', () => {
    expect(Status).toBe(RootStatus)
    expect(StatusType).toBe(RootStatusType)
    expect(new Status()).toBeInstanceOf(RootStatus)
  })

  it('matches root Status members', () => {
    const members = (Class: object) =>
      Object.getOwnPropertyNames(
        (Class as { prototype: object }).prototype,
      ).sort()

    expect(members(Status)).toEqual(members(RootStatus))
    expect(Object.keys(new Status())).toEqual(Object.keys(new RootStatus()))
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
