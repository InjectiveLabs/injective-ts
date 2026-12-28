import {
  TransportError,
  InjectiveClientError,
  UnexpectedResponseError,
} from './base.js'

export const decodeResponse = <T>(decode: () => T): T => {
  try {
    return decode()
  } catch (error) {
    if (error instanceof InjectiveClientError) {
      throw error
    }

    throw new UnexpectedResponseError('The response could not be decoded', {
      cause: error,
    })
  }
}

/**
 * Whether the node answered that there is no such thing. An endpoint that does
 * not exist fails with the same code, but also has an HTTP status.
 */
export const isNotFound = (error: unknown): boolean =>
  error instanceof TransportError &&
  error.code === 'NOT_FOUND' &&
  error.status === undefined
