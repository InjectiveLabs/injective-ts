import { applyCode } from './applyCode.js'
import { fetchCode } from './fetchCode.js'
import { fetchReferral } from './fetchReferral.js'
import { signCreateCode } from './signCreateCode.js'
import { createReferralConfigSchema } from './config.js'
import { prepareApplyCode } from './prepareApplyCode.js'
import { validateInput, defineExtension } from '../extension/index.js'
import type { ReferralConfig } from './config.js'
import type { FetchCodeRequest } from './fetchCode.js'
import type { SignOptions } from '../actions/signer/index.js'
import type { Referral, FetchReferralRequest } from './fetchReferral.js'
import type {
  SignedCreateCode,
  SignCreateCodeRequest,
} from './signCreateCode.js'
import type {
  ApplyCodeRequest,
  PrepareApplyCodeRequest,
} from './prepareApplyCode.js'
import type {
  Extension,
  TxReceipt,
  EncodedMsg,
  RequestOptions,
  IncludedTxOptions,
} from '../types/index.js'

export type ReferralReadActions = {
  /**
   * Fetches the code that an account applied and whose it is, or `undefined`
   * when it applied none.
   *
   * @example
   * ```ts
   * const applied = await client.referral.fetchReferral({ address: 'inj1...' })
   * ```
   *
   * @throws `FetchReferralError`
   */
  fetchReferral(
    request: FetchReferralRequest,
    options?: RequestOptions,
  ): Promise<Referral | undefined>
  /**
   * Fetches the referral code of an account, or `undefined` when it has none.
   *
   * @example
   * ```ts
   * const code = await client.referral.fetchCode({ referrer: 'inj1...' })
   * ```
   *
   * @throws `FetchCodeError`
   */
  fetchCode(
    request: FetchCodeRequest,
    options?: RequestOptions,
  ): Promise<string | undefined>
  /**
   * Builds the message that applies a referral code without sending it, to batch
   * it with others or to simulate it. Needs no signer when `invitee` is given.
   *
   * @example
   * ```ts
   * const msg = await client.referral.prepareApplyCode({ code: 'BULLISH' })
   * ```
   *
   * @throws `PrepareApplyCodeError`
   */
  prepareApplyCode(
    request: PrepareApplyCodeRequest,
    options?: RequestOptions,
  ): Promise<EncodedMsg>
}

export type ReferralWriteActions = {
  /**
   * Applies a referral code to the account of the signer. Resolves once the
   * transaction is in a block. An account can only do this once.
   *
   * @example
   * ```ts
   * const { txHash } = await client.referral.applyCode({ code: 'BULLISH' })
   * ```
   *
   * @throws `ApplyCodeError`
   */
  applyCode(
    request: ApplyCodeRequest,
    options?: IncludedTxOptions,
  ): Promise<TxReceipt>
  /**
   * Signs the request for a referral code. Nothing is sent: submit the result to
   * the backend of the programme. Cosmos signers can't sign it, but their
   * session can with `signWith: 'session'`.
   *
   * The signature is only valid for the case of `code`, so it has to be the one
   * that the backend verifies. The True Current app always signs upper case.
   *
   * @example
   * ```ts
   * const signed = await client.referral.signCreateCode({ code: 'BULLISH' })
   * ```
   *
   * @throws `SignCreateCodeError`
   */
  signCreateCode(
    request: SignCreateCodeRequest,
    options?: SignOptions,
  ): Promise<SignedCreateCode>
}

/**
 * Adds `client.referral`: referral codes. Applying and creating them needs a
 * client with a signer.
 *
 * @example
 * ```ts
 * const client = createClient({ signer }).extend(referral())
 * const applied = await client.referral.fetchReferral({ address: 'inj1...' })
 * ```
 *
 * @throws `ValidationError`
 */
export const referral = (
  config: ReferralConfig = {},
): Extension<'referral', ReferralReadActions, ReferralWriteActions> => {
  validateInput(createReferralConfigSchema(), config)

  return defineExtension({
    name: 'referral',
    read: (context): ReferralReadActions => ({
      fetchReferral: (request, options) =>
        fetchReferral(context, request, { ...options, config }),
      fetchCode: (request, options) =>
        fetchCode(context, request, { ...options, config }),
      prepareApplyCode: (request, options) =>
        prepareApplyCode(context, request, { ...options, config }),
    }),
    write: (context): ReferralWriteActions => ({
      applyCode: (request, options) =>
        applyCode(context, request, { ...options, config }),
      signCreateCode: (request, options) =>
        signCreateCode(context, request, options),
    }),
  })
}
