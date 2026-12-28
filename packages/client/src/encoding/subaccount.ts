import { invalid } from '../errors/index.js'
import { ethToInjective, injectiveToEth, normalizeAddress } from './address.js'
import type { Hex, InjectiveAddress } from '../types/index.js'

const NONCE_LENGTH = 24
const MAX_NONCE = 0xffffffff
const OWNER_END = 42

const SUBACCOUNT_ID = /^0x[0-9a-f]{64}$/i

/** Whether it is a full `0x` subaccount id, whoever owns it. */
export const isSubaccountId = (value: string): value is Hex =>
  SUBACCOUNT_ID.test(value)

const assertSubaccountId = (subaccountId: string): void => {
  if (!isSubaccountId(subaccountId)) {
    throw invalid('subaccountId', `Invalid subaccount id: ${subaccountId}`)
  }
}

/**
 * The id of a subaccount of an `inj1` or `0x` address.
 *
 * @example
 * ```ts
 * getSubaccountId('inj1...', 1) // '0x...000000000000000000000001'
 * ```
 */
export const getSubaccountId = (address: string, nonce = 0): Hex => {
  if (!Number.isSafeInteger(nonce) || nonce < 0 || nonce > MAX_NONCE) {
    throw invalid('nonce', `Invalid subaccount nonce: ${nonce}`)
  }

  const owner = injectiveToEth(normalizeAddress(address)).toLowerCase()

  return `${owner as Hex}${nonce.toString(16).padStart(NONCE_LENGTH, '0')}`
}

/** Whether it is the subaccount with nonce `0`, which spends bank balances. */
export const isDefaultSubaccountId = (subaccountId: string): boolean =>
  isSubaccountId(subaccountId) &&
  subaccountId.endsWith('0'.repeat(NONCE_LENGTH))

/** The address that a subaccount belongs to. */
export const getSubaccountOwner = (subaccountId: string): InjectiveAddress => {
  assertSubaccountId(subaccountId)

  return ethToInjective(subaccountId.slice(0, OWNER_END).toLowerCase())
}

/** The number of a subaccount among those of its owner. */
export const getSubaccountNonce = (subaccountId: string): bigint => {
  assertSubaccountId(subaccountId)

  return BigInt(`0x${subaccountId.slice(OWNER_END)}`)
}

/**
 * Checks that a subaccount belongs to an `inj1` or `0x` address.
 *
 * @throws `ValidationError` when it is of another address
 */
export const assertSubaccountOwnedBy = (
  subaccountId: string,
  ownerAddress: string,
): void => {
  if (getSubaccountOwner(subaccountId) !== normalizeAddress(ownerAddress)) {
    throw invalid(
      'subaccountId',
      `The subaccount ${subaccountId} does not belong to ${ownerAddress}`,
    )
  }
}
