import type { KeyVault } from './vault.js'
import type { AutosignSetup } from './types.js'
import type { GrantCache } from './grantCache.js'
import type { InjectiveAddress } from '../types/index.js'

export type SetupRun = {
  readonly signal?: AbortSignal
  readonly result: Promise<AutosignSetup>
}

export type AutosignState = {
  readonly vault: KeyVault
  readonly cache: GrantCache
  readonly setupRuns: Map<InjectiveAddress, SetupRun>
  readonly warmUps: Map<InjectiveAddress, Promise<void>>
}
