import * as v from 'valibot'
import { createCodeSchema } from './schemas.js'
import { validateInput } from '../extension/index.js'
import { injectiveToEth } from '../encoding/address.js'
import { assertSignOptions } from '../actions/signer/options.js'
import { getAddress, signTypedData } from '../actions/signer/index.js'
import { resolveSigningChain } from '../actions/signer/resolveSigningChain.js'
import {
  SignerError,
  makeErrorGuard,
  WrongChainError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
} from '../errors/index.js'
import type { SignOptions } from '../actions/signer/index.js'
import type {
  Hex,
  InjectiveAddress,
  SigningClientContext,
} from '../types/index.js'

const MS_PER_MINUTE = 60_000
const DEFAULT_LIFETIME_MS = 5 * MS_PER_MINUTE
const MAX_LIFETIME_MS = 10 * MS_PER_MINUTE

export type SignCreateCodeRequest = {
  /**
   * 5 to 32 letters and digits, signed exactly as given. It can't be changed
   * later.
   */
  readonly code: string
  /** At most 10 minutes from now. Defaults to 5 minutes. */
  readonly expiresAt?: Date
}

export type SignedCreateCode = {
  /** The primary wallet, also when the session signed. */
  readonly referrer: InjectiveAddress
  readonly code: string
  readonly expiresAt: Date
  /** The chain in the domain of what was signed. */
  readonly evmChainId: number
  readonly signature: Hex
}

const createRequestSchema = (now: number) =>
  v.object({
    code: createCodeSchema(),
    expiresAt: v.optional(
      v.pipe(
        v.date(),
        v.check(
          (date) =>
            date.getTime() > now && date.getTime() <= now + MAX_LIFETIME_MS,
          'Expected a time within the next 10 minutes',
        ),
      ),
      () => new Date(now + DEFAULT_LIFETIME_MS),
    ),
  })

export type SignCreateCodeError =
  | SignerError
  | ValidationError
  | WrongChainError
  | UserRejectedError
  | GrpcTransportError
  | AutosignVaultError
  | AccountMismatchError
  | AutosignNotReadyError

export const SignCreateCodeError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  ValidationError,
  WrongChainError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
)

/**
 * Signs the request for a referral code. Nothing is sent: submit the result to
 * the backend of the programme. Cosmos signers can't sign it, but their session
 * can with `signWith: 'session'`.
 *
 * The signature is only valid for the case of `code`, so it has to be the one
 * that the backend verifies. The True Current app always signs upper case.
 *
 * @example
 * ```ts
 * const signed = await signCreateCode(client, { code: 'BULLISH' })
 * ```
 *
 * @throws {@link SignCreateCodeError}
 */
export const signCreateCode = async (
  context: SigningClientContext,
  request: SignCreateCodeRequest,
  options: SignOptions = {},
): Promise<SignedCreateCode> => {
  const { code, expiresAt } = validateInput(
    createRequestSchema(Date.now()),
    request,
  )

  assertSignOptions(options)

  const evmChainId = await resolveSigningChain(context, options)
  const referrer = await getAddress(context, { signal: options.signal })
  const { signature } = await signTypedData(
    context,
    {
      primaryType: 'CreateReferrerCode',
      domain: { name: 'TC Referrals', version: '1', chainId: evmChainId },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        CreateReferrerCode: [
          { name: 'referrer', type: 'address' },
          { name: 'code', type: 'string' },
          { name: 'expiresAt', type: 'uint64' },
        ],
      },
      message: {
        code,
        referrer: injectiveToEth(referrer),
        expiresAt: BigInt(expiresAt.getTime()),
      },
    },
    options,
  )

  return { code, referrer, expiresAt, evmChainId, signature }
}
