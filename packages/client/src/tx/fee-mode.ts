import { askSigner } from './signing.js'
import { requireGateway } from './run.js'
import { getFeePayer } from './gateway.js'
import { fetchAccountInfo } from './gas.js'
import { toRecoveryId } from '../encoding/signature.js'
import { normalizeAddress } from '../encoding/address.js'
import { invalid, SignerError } from '../errors/index.js'
import { SignerType, FeeModeType } from '../types/index.js'
import { assertProtoJsonEncoding } from '../encoding/assertEncodings.js'
import type { TxRun } from './run.js'
import type { CoSign, PayerInfo } from './signing.js'
import type { SequenceReservation } from './sequence.js'
import type {
  Signer,
  FeeMode,
  FeePayerFeeMode,
  ExecuteTxOptions,
  FeeDelegationFeeMode,
} from '../types/index.js'

export type Payer = {
  readonly address: string
  readonly pubKey?: Uint8Array
  readonly coSign?: CoSign
  readonly isPresigned?: boolean
  readonly isShared?: boolean
}

export type ResolvedFeeMode =
  | { readonly type: 'direct'; readonly granter?: string }
  | FeePayerFeeMode
  | FeeDelegationFeeMode

const COSMOS_SIGNATURE_LENGTH = 64
const EIP712_SIGNATURE_LENGTH = 65

export const FEE_PAYER_NEEDS_ONE_SIGNATURE =
  'Pass either coSign or feePayerSignature, not both'

export const hasOneFeePayerSignature = ({
  coSign,
  feePayerSignature,
}: {
  readonly coSign?: unknown
  readonly feePayerSignature?: unknown
}): boolean => !coSign !== !feePayerSignature

const assertSignerSupport = (
  { type }: Signer,
  { type: feeMode }: FeeMode,
): void => {
  if (feeMode === FeeModeType.feeGrant && type === SignerType.eip712) {
    throw invalid(
      'feeMode',
      'The chain ignores fee grants of EIP-712 signers. Use `feeDelegation`',
    )
  }

  if (feeMode === FeeModeType.feeDelegation && type === 'cosmos-amino') {
    throw invalid('feeMode', 'Fee delegation does not support Amino signers')
  }
}

const assertPresignedTerms = (
  { gas, timeoutHeight }: ExecuteTxOptions,
  feeMode: FeeMode,
): void => {
  if (
    feeMode.type === 'feePayer' &&
    feeMode.feePayerSignature &&
    (gas?.limit === undefined ||
      gas.price === undefined ||
      timeoutHeight === undefined)
  ) {
    throw invalid(
      'feeMode.feePayerSignature',
      'A signature made in advance only matches with the same gas.limit, ' +
        'gas.price and timeoutHeight. Set them, or pass coSign',
    )
  }
}

export const assertOtherFeePayer = (
  signerAddress: string,
  feeMode: FeeMode,
): void => {
  if (
    feeMode.type === 'feePayer' &&
    normalizeAddress(feeMode.feePayer) === signerAddress
  ) {
    throw invalid('feeMode.feePayer', 'The fee payer is the signer itself')
  }
}

const needsGateway = (feeMode: FeeMode): boolean =>
  feeMode.type === 'feeDelegation' ||
  (feeMode.type === 'feeGrant' && !feeMode.granter)

export const validateFeeTerms = (
  {
    signer,
    options,
    ...service
  }: Pick<TxRun, 'network' | 'gateway' | 'options'> & {
    readonly signer: Signer
  },
  feeMode: FeeMode,
): void => {
  assertSignerSupport(signer, feeMode)
  assertPresignedTerms(options, feeMode)

  if (needsGateway(feeMode)) {
    requireGateway(service)
  }
}

export const validateFeeMode = (
  { msgs, account }: TxRun,
  feeMode: FeeMode,
): void => {
  assertSignerSupport(account.signer, feeMode)
  assertOtherFeePayer(account.address, feeMode)

  // The service takes proto JSON, also for what is signed with V1.
  if (feeMode.type === 'feeDelegation' && account.signMode === 'aminoJson') {
    assertProtoJsonEncoding(msgs)
  }

  if (feeMode.type === 'feePayer' && !hasOneFeePayerSignature(feeMode)) {
    throw invalid('feeMode', FEE_PAYER_NEEDS_ONE_SIGNATURE)
  }
}

const createCoSign =
  (
    { account, request: { signal } }: TxRun,
    { coSign, feePayerSignature }: FeePayerFeeMode,
  ): CoSign =>
  async (context) => {
    const signature =
      feePayerSignature ??
      (coSign && (await askSigner(() => coSign(context), signal)))
    const length =
      account.type === 'eip712'
        ? EIP712_SIGNATURE_LENGTH
        : COSMOS_SIGNATURE_LENGTH

    if (signature?.length !== length) {
      throw new SignerError(
        `Expected a ${length}-byte signature from the fee payer`,
      )
    }

    // Unlike the signer, the chain recovers the payer, and only from 0 or 1.
    return account.type === 'eip712'
      ? signature.map((byte, index) =>
          index === EIP712_SIGNATURE_LENGTH - 1 ? toRecoveryId(byte) : byte,
        )
      : signature
  }

export const resolvePayer = async (
  run: TxRun,
  feeMode: ResolvedFeeMode,
): Promise<Payer | undefined> => {
  if (feeMode.type === 'direct') {
    return undefined
  }

  if (feeMode.type === 'feeDelegation') {
    const { address, pubKey } = await getFeePayer(
      requireGateway(run),
      run.request,
    )

    return run.account.type === 'eip712'
      ? { address }
      : { address, pubKey, isShared: true }
  }

  const address = normalizeAddress(feeMode.feePayer)
  const payer = {
    address,
    coSign: createCoSign(run, feeMode),
    isPresigned: feeMode.feePayerSignature !== undefined,
  }

  if (run.account.type === 'eip712') {
    return payer
  }

  const pubKey =
    feeMode.feePayerPubKey ??
    (await fetchAccountInfo(run.grpc, address, run.request)).pubKey

  if (!pubKey) {
    throw invalid(
      'feeMode.feePayerPubKey',
      `The chain does not know the public key of ${address} yet. Pass it`,
    )
  }

  return { ...payer, pubKey }
}

export const toPayerInfo = (
  payer?: Payer,
  position?: SequenceReservation,
): PayerInfo | undefined =>
  payer?.pubKey && position
    ? { pubKey: payer.pubKey, sequence: position.sequence }
    : undefined
