import {
  SignerError,
  mapWalletError,
  UserRejectedError,
} from '../errors/index.js'

const MAX_DEPTH = 10

const USER_REJECTED_CODE = 4001

/** "Not satisfied", "canceled by user", and refused outside of an app. */
const LEDGER_REJECTED_CODES: readonly unknown[] = ['6985', '6982', '5501']

const LEDGER_REJECTED_TAGS: readonly unknown[] = [
  'ActionRefusedError',
  'RefusedByUserDAError',
]

type LedgerErrorLike = {
  readonly _tag?: unknown
  readonly message?: unknown
  readonly errorCode?: unknown
  readonly originalError?: unknown
}

const toChain = (error: unknown): LedgerErrorLike[] => {
  const chain: LedgerErrorLike[] = []

  for (
    let current = error;
    typeof current === 'object' && current !== null && chain.length < MAX_DEPTH;
    current = (current as LedgerErrorLike).originalError
  ) {
    chain.push(current)
  }

  return chain
}

export const createRejection = (cause: unknown): UserRejectedError =>
  new UserRejectedError('The user rejected the request', {
    cause,
    code: USER_REJECTED_CODE,
  })

export const toSignerError = (error: unknown): SignerError => {
  if (error instanceof SignerError) {
    return error
  }

  const chain = toChain(error)
  const isRejected = chain.some(
    ({ _tag, errorCode }) =>
      LEDGER_REJECTED_TAGS.includes(_tag) ||
      LEDGER_REJECTED_CODES.includes(errorCode),
  )

  if (isRejected || mapWalletError(error) instanceof UserRejectedError) {
    return createRejection(error)
  }

  const message = chain.map((it) => it.message).find(Boolean) ?? chain[0]?._tag
  const code = chain
    .map(({ errorCode }) => errorCode)
    .find((it) => typeof it === 'string')

  return message
    ? new SignerError(String(message), { code, cause: error })
    : mapWalletError(error)
}

export const askWallet = async <T>(request: () => Promise<T>): Promise<T> => {
  try {
    return await request()
  } catch (error) {
    throw toSignerError(error)
  }
}
