import { SignerError, UserRejectedError } from './base.js'

const EIP1193_USER_REJECTED = 4001
const WALLET_CONNECT_USER_REJECTED = 5000

const LEDGER_REJECTED_STATUS = /^(?:27013|(?:0x)?6985)$/i

const REJECTION_CODES: readonly unknown[] = [
  EIP1193_USER_REJECTED,
  WALLET_CONNECT_USER_REJECTED,
]

const REJECTION_MESSAGES = [
  /\buser (?:has )?(?:rejected|denied|declined|cancell?ed)\b/i,
  /\b(?:rejected|denied|declined|cancell?ed) by (?:the )?user\b/i,
  /\b(?:request|transaction) (?:was )?(?:rejected|declined)\b/i,
  /\b0x6985\b/i,
]

const MAX_CAUSE_DEPTH = 10

const readProperty = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined

const errorMessage = (error: unknown): string =>
  typeof error === 'string'
    ? error
    : String(readProperty(error, 'message') ?? '')

const isUserRejection = (error: unknown, depth = 0): boolean => {
  if (error === undefined || error === null || depth > MAX_CAUSE_DEPTH) {
    return false
  }

  const message = errorMessage(error)

  return (
    REJECTION_CODES.includes(readProperty(error, 'code')) ||
    LEDGER_REJECTED_STATUS.test(String(readProperty(error, 'statusCode'))) ||
    readProperty(error, 'name') === 'UserRejectedRequestError' ||
    REJECTION_MESSAGES.some((pattern) => pattern.test(message)) ||
    isUserRejection(readProperty(error, 'cause'), depth + 1) ||
    isUserRejection(
      readProperty(readProperty(error, 'data'), 'originalError'),
      depth + 1,
    )
  )
}

export const mapWalletError = (error: unknown): SignerError => {
  if (error instanceof SignerError) {
    return error
  }

  if (isUserRejection(error)) {
    return new UserRejectedError('The user rejected the request', {
      cause: error,
    })
  }

  return new SignerError(errorMessage(error) || 'The wallet request failed', {
    cause: error,
  })
}

export const requestWallet = async <T>(
  request: () => T | Promise<T>,
): Promise<T> => {
  try {
    return await request()
  } catch (error) {
    throw mapWalletError(error)
  }
}
