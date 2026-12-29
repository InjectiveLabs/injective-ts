import { invalid } from '../errors/index.js'

export const rejectRole = (
  request: object,
  key: string,
  role: string,
): void => {
  const { [key]: account } = (request ?? {}) as Record<string, unknown>

  if (account !== undefined) {
    throw invalid(
      key,
      `The attached signer is always the ${role}. Attach another one instead`,
    )
  }
}
