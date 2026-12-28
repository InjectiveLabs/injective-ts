import {
  decodeResponse,
  ValidationError,
  UnexpectedResponseError,
} from '../../errors/index.js'

export const decodeIndexerResponse = <T>(decode: () => T): T => {
  try {
    return decodeResponse(decode)
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error
    }

    throw new UnexpectedResponseError('The response could not be decoded', {
      cause: error,
    })
  }
}
