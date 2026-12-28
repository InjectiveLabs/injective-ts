import { withPath } from './withPath.js'
import { resolveSignerAddress } from '../context.js'
import {
  getSubaccountId,
  assertSubaccountOwnedBy,
} from '../../encoding/subaccount.js'
import type { PrepareContext } from '../context.js'
import type {
  Hex,
  RequestOptions,
  InjectiveAddress,
} from '../../types/index.js'

export const resolveSender = async (
  context: PrepareContext,
  sender: InjectiveAddress | undefined,
  options?: RequestOptions,
): Promise<InjectiveAddress> =>
  sender ?? resolveSignerAddress(context, 'sender', options?.signal)

export const assertOwnSubaccount = (
  owner: InjectiveAddress,
  subaccountId: string,
  path = 'subaccountId',
): void => withPath(path, () => assertSubaccountOwnedBy(subaccountId, owner))

export const resolveSubaccountId = <Id extends string>(
  sender: InjectiveAddress,
  subaccountId: Id | undefined,
  path?: string,
): Id | Hex => {
  if (subaccountId === undefined) {
    return getSubaccountId(sender)
  }

  assertOwnSubaccount(sender, subaccountId, path)

  return subaccountId
}
