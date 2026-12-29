import * as v from 'valibot'
import {
  invalid,
  validateInput,
  createAddressSchema,
} from '../extension/index.js'
import type { NetworkConfig, InjectiveAddress } from '../types/index.js'

export type ReferralConfig = {
  /**
   * The referral contract per `chainId`: an `inj1` or `0x` address. Wins over
   * the one that the package knows.
   */
  readonly contracts?: Readonly<Record<string, string>>
}

export type ReferralConfigOptions = {
  /** For another contract. Bound methods get it from `referral(...)`. */
  readonly config?: ReferralConfig
}

const CONTRACTS: Readonly<Record<string, InjectiveAddress>> = {
  'injective-1': 'inj1h0al4r880qqzkq8kwhrylzums336ggzhsdanyr',
  'injective-888': 'inj13m90md73kyg90rmuluvjj7qcukeltrkdvs90jl',
  'injective-777': 'inj14483x4pm76hwpzyvj56ccarl8kls3tdy7p8xfx',
}

export const createReferralConfigSchema = () =>
  v.object({
    contracts: v.optional(v.record(v.string(), createAddressSchema())),
  })

export const resolveContract = (
  { chainId }: NetworkConfig,
  { config = {} }: ReferralConfigOptions = {},
): InjectiveAddress => {
  const { contracts } = validateInput(createReferralConfigSchema(), config)
  const contract = contracts?.[chainId] ?? CONTRACTS[chainId]

  if (!contract) {
    throw invalid(
      'contracts',
      `Pass the referral contract of the chain "${chainId}"`,
    )
  }

  return contract
}
