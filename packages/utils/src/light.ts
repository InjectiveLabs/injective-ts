// Status and the formatters come from their own modules, so they are the same objects as the root
// entry's. The constants and helpers stay as copies here: their modules import BigNumber, and
// React Native (Metro) loads this entry without tree-shaking.
export { Status, StatusType } from './status.js'
export {
  capitalize,
  toPascalCase,
  snakeToPascal,
  formatWalletAddress,
} from './formatters.js'

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export const INJ_DENOM = 'inj'
export const INJECTIVE_DENOM = 'inj'

export const DEFAULT_FEE_DENOM = 'inj'
export const DEFAULT_GAS_LIMIT = 400000
export const DEFAULT_IBC_GAS_LIMIT = 300000
export const DEFAULT_GAS_PRICE = 160000000
export const DEFAULT_EXCHANGE_LIMIT = 200000

export const DEFAULT_BRIDGE_FEE_DENOM = 'inj'
export const DEFAULT_BRIDGE_FEE_PRICE = '160000000'
export const DEFAULT_BRIDGE_FEE_AMOUNT = '200000000000000'

export const DEFAULT_BLOCK_TIMEOUT_HEIGHT = 60
export const DEFAULT_BLOCK_TIME_IN_SECONDS = 0.7

export const DEFAULT_TX_BLOCK_INCLUSION_TIMEOUT_IN_MS = Math.floor(
  DEFAULT_BLOCK_TIMEOUT_HEIGHT * DEFAULT_BLOCK_TIME_IN_SECONDS * 1000,
)
export const DEFAULT_TX_POLL_INTERVAL_MS = 500
export const DEFAULT_TX_POLL_CALL_TIMEOUT_MS = 3000
export const DEFAULT_TIMESTAMP_TIMEOUT_MS = 60 * 1000 * 3

export const getDefaultStdFee = () => ({
  amount: [
    {
      denom: 'inj',
      amount: String(DEFAULT_GAS_LIMIT * DEFAULT_GAS_PRICE),
    },
  ],
  gas: DEFAULT_GAS_LIMIT.toString(),
  payer: '',
  granter: '',
  feePayer: '',
})

export const DEFAULT_STD_FEE_BY_DENOM = (denom: string = 'inj') => ({
  amount: [
    {
      denom,
      amount: String(DEFAULT_GAS_LIMIT * DEFAULT_GAS_PRICE),
    },
  ],
  gas: DEFAULT_GAS_LIMIT.toString(),
})

export const sleep = (timeout: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, timeout))

export const awaitAll = async <T, S>(
  array: Array<T>,
  callback: (item: T) => Promise<S>,
): Promise<Awaited<S>[]> =>
  await Promise.all(array.map(async (item: T) => await callback(item)))

export const awaitForAll = async <T, S>(
  array: Array<T>,
  callback: (item: T) => Promise<S>,
  onError?: (error: unknown, item: T, index: number) => void,
): Promise<S[]> => {
  const result = [] as S[]

  for (let index = 0; index < array.length; index += 1) {
    try {
      result.push(await callback(array[index]))
    } catch (error: unknown) {
      if (onError) {
        onError(error, array[index], index)
      }
    }
  }

  return result
}

export const splitArrayToChunksThrow = <T>({
  array,
  filter,
  chunkSize,
}: {
  array: Array<T>
  chunkSize: number
  filter?: (item: T) => boolean
}) => {
  const chunks = []
  const chunkSizeInNumber = Number(chunkSize)

  if (
    !Number.isFinite(chunkSizeInNumber) ||
    !Number.isInteger(chunkSizeInNumber) ||
    chunkSizeInNumber <= 0
  ) {
    throw new Error('Invalid chunk size, must be a positive integer')
  }

  for (let index = 0; index < array.length; index += chunkSizeInNumber) {
    const chunk = array.slice(index, index + chunkSizeInNumber)

    if (filter) {
      chunks.push(chunk.filter(filter))
    } else {
      chunks.push(chunk)
    }
  }

  return chunks
}

export const splitArrayToChunks = <T>({
  array,
  filter,
  chunkSize,
}: {
  array: Array<T>
  chunkSize: number
  filter?: (item: T) => boolean
}) => {
  try {
    return splitArrayToChunksThrow({ array, chunkSize, filter })
  } catch {
    return [array]
  }
}
