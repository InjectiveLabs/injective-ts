import { normalizeAddress } from '../encoding/address.js'
import { AccountMismatchError } from '../errors/index.js'

export const assertAccount = (expected: string, actual: string): void => {
  const expectedAddress = normalizeAddress(expected)
  const actualAddress = normalizeAddress(actual)

  if (actualAddress !== expectedAddress) {
    throw new AccountMismatchError(
      `Expected the account ${expectedAddress}, but the wallet used ` +
        `${actualAddress}, or signed something else`,
      { actualAddress, expectedAddress },
    )
  }
}
