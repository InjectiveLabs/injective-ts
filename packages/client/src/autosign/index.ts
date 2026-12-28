export { OnIneligible } from './types.js'
export { autosign } from './extension.js'
export { checkMsgsEligibility } from './eligibility.js'
export { memoryVault, indexedDbVault } from './vault.js'
export type { AutosignEligibility } from './eligibility.js'
export { diffGrants, GrantReason, prepareRevokes } from './grants.js'
export type {
  KeyVault,
  AutosignVaultKey,
  AutosignVaultEntry,
  IndexedDbVaultOptions,
} from './vault.js'
export type {
  GrantPlan,
  DiffGrantsRequest,
  AutosignGrantSpec,
  ResolvedGrantSpec,
  PrepareRevokesRequest,
} from './grants.js'
export {
  deriveAutosignKey,
  buildAutosignPayload,
  buildAutosignTypedData,
  generateEphemeralAutosignKey,
  deriveAutosignKeyFromSignature,
} from './derivation.js'
export {
  SetupError,
  RenewError,
  GrantError,
  RevokeError,
  StatusError,
  DeriveKeyError,
  PlanGrantsError,
  ClearLocalKeyError,
  PrepareRevokesError,
  GetSessionAddressError,
} from './errors.js'
export type {
  AutosignPlan,
  AutosignSetup,
  AutosignStatus,
  AutosignOptions,
  AutosignSession,
  AutosignFeeMode,
  AutosignReadScope,
  AutosignPlanRequest,
  AutosignReadActions,
  AutosignSigningScope,
  AutosignRevokeRequest,
  AutosignWriteActions,
} from './types.js'
export type {
  AutosignKey,
  AutosignDerivation,
  AutosignDerivationV1,
  AutosignDerivationV2,
  AutosignPayloadParams,
  AutosignTypedDataParams,
  AutosignSignatureParams,
  DeriveAutosignKeyRequest,
  AutosignDerivationEphemeral,
  DeterministicAutosignDerivation,
} from './derivation.js'
