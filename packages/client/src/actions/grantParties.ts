import { invalid } from '../errors/index.js'
import { resolveSignerAddress } from './context.js'
import type { PrepareContext } from './context.js'
import type { InjectiveAddress } from '../types/index.js'

export type GrantParties = {
  readonly granter?: InjectiveAddress
  readonly grantee: InjectiveAddress
}

export const resolveGranter = async (
  context: PrepareContext,
  { granter, grantee }: GrantParties,
  signal?: AbortSignal,
): Promise<InjectiveAddress> => {
  const resolved =
    granter ?? (await resolveSignerAddress(context, 'granter', signal))

  if (resolved === grantee) {
    throw invalid('grantee', 'Expected another account than the granter')
  }

  return resolved
}
