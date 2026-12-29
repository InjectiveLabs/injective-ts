import { UnexpectedResponseError } from '../errors/index.js'

export const decodeGatewayResponse = <T>(subject: string, run: () => T): T => {
  try {
    return run()
  } catch (error) {
    throw error instanceof UnexpectedResponseError
      ? error
      : new UnexpectedResponseError(
          `The server returned ${subject} that is not valid`,
          { cause: error },
        )
  }
}
