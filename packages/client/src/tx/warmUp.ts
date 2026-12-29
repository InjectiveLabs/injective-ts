import { createRun } from './run.js'
import { watchInvalidation } from './chainCache.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { MSG_EXEC, warmUpGrant } from './feeGrants.js'
import { validateFeeMode, validateFeeTerms } from './fee-mode.js'
import {
  fetchAccountInfo,
  fetchDynamicGasPrice,
  fetchLatestBlockHeight,
} from './gas.js'
import type { TxContext } from './run.js'
import type { RequestOptions } from '../types/index.js'

export const warmUpSession = async (
  context: TxContext,
  { retries, ...options }: RequestOptions = {},
): Promise<() => void> => {
  const { feeMode } = context[CLIENT_INTERNAL]
  const created = await createRun(
    context,
    [{ typeUrl: MSG_EXEC, value: new Uint8Array() }],
    options,
  )
  const run = {
    ...created,
    request: {
      ...created.request,
      retries: retries ?? created.request.retries,
    },
  }
  const { grpc, cache, account, manager, network, request } = run
  const { address, signer } = account

  validateFeeMode(run, feeMode)
  validateFeeTerms({ ...run, signer }, feeMode)

  const readAt = Date.now()
  const isInvalidated = watchInvalidation(address)
  const needsGrant = feeMode.type === 'feeGrant' && !feeMode.granter
  const [answer, gasPrice] = await Promise.all([
    needsGrant ? warmUpGrant(run) : undefined,
    fetchDynamicGasPrice(grpc, request).catch(() => undefined),
  ])
  const [position, height] = await Promise.all([
    answer?.position ? undefined : fetchAccountInfo(grpc, address, request),
    answer?.height ? undefined : fetchLatestBlockHeight(grpc, request),
  ])

  return () => {
    answer?.apply()

    if (position && !isInvalidated()) {
      manager.observe(
        network.chainId,
        address,
        position.accountNumber,
        position.sequence,
      )
    }

    if (height !== undefined) {
      cache.height = { readAt, value: height }
    }

    if (gasPrice !== undefined) {
      cache.gasPrice = { readAt, value: gasPrice }
    }
  }
}
