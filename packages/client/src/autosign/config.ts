import * as v from 'valibot'
import { memoryVault } from './vault.js'
import { OnIneligible } from './types.js'
import { FeeModeType } from '../types/index.js'
import { DEFAULT_PRODUCT } from './derivation.js'
import { assertTxOptions } from '../actions/schemas.js'
import { invalid, parseUserInput } from '../errors/index.js'
import {
  createNameSchema,
  createDerivationSchema,
  createGrantDurationSchema,
  createRenewThresholdSchema,
} from './schemas.js'
import {
  toExpiration,
  assertOneGrantPerSlot,
  createGrantSpecsSchema,
  DEFAULT_GRANT_DURATION_SECONDS,
  DEFAULT_RENEW_THRESHOLD_SECONDS,
} from './grants.js'
import type { FeeMode } from '../types/index.js'
import type { AutosignOptions } from './types.js'

export type AutosignConfig = AutosignOptions &
  Required<
    Pick<
      AutosignOptions,
      | 'now'
      | 'vault'
      | 'product'
      | 'derivation'
      | 'onIneligible'
      | 'grantDurationSeconds'
      | 'renewThresholdSeconds'
    >
  >

const createOptionsSchema = () =>
  v.object({
    now: v.function(),
    product: createNameSchema(),
    network: v.optional(createNameSchema()),
    domainName: v.optional(createNameSchema()),
    grants: createGrantSpecsSchema(),
    onIneligible: v.picklist([OnIneligible.fallback, OnIneligible.throw]),
    grantDurationSeconds: createGrantDurationSchema(),
    renewThresholdSeconds: createRenewThresholdSchema(),
    derivation: createDerivationSchema(),
  })

const assertSessionCanPay = (feeMode?: FeeMode): void => {
  assertTxOptions({ feeMode })

  if (feeMode?.type === FeeModeType.feePayer) {
    throw invalid(
      'feeMode',
      'A fee payer signs for the primary wallet, not for the session. Use ' +
        '`feeGrant`, `feeDelegation` or `direct`',
    )
  }
}

export const resolveConfig = (options: AutosignOptions): AutosignConfig => {
  const config: AutosignConfig = {
    ...options,
    now: options.now ?? Date.now,
    vault: options.vault ?? memoryVault(),
    product: options.product ?? DEFAULT_PRODUCT,
    derivation: options.derivation ?? { version: 'v1' },
    onIneligible: options.onIneligible ?? OnIneligible.fallback,
    grantDurationSeconds:
      options.grantDurationSeconds ?? DEFAULT_GRANT_DURATION_SECONDS,
    renewThresholdSeconds:
      options.renewThresholdSeconds ?? DEFAULT_RENEW_THRESHOLD_SECONDS,
  }

  parseUserInput(createOptionsSchema(), config)
  assertOneGrantPerSlot('grants', config.grants)
  assertSessionCanPay(options.feeMode)
  toExpiration(config.now(), config.grantDurationSeconds)

  if (config.renewThresholdSeconds >= config.grantDurationSeconds) {
    throw invalid(
      'renewThresholdSeconds',
      'Expected less than `grantDurationSeconds`, or every grant would need to ' +
        'be renewed right away',
    )
  }

  return config
}
