import { askSigner } from './signing.js'
import { requireGateway } from './run.js'
import { fetchAccountInfo } from './gas.js'
import { throwIfAborted } from './async.js'
import { sleep } from '../transport/index.js'
import { toRecoveryId } from '../encoding/eip712.js'
import { normalizeAddress } from '../encoding/address.js'
import { getFeePayer, prepareTxPrerequisites } from './gateway.js'
import {
  invalid,
  SignerError,
  TransportError,
  GrpcTransportError,
} from '../errors/index.js'
import type { TxRun } from './run.js'
import type { AllowedMessages } from './gateway.js'
import type { CoSign, PayerInfo } from './signing.js'
import type { SequenceReservation } from './sequence.js'
import type {
  FeeMode,
  EncodedMsg,
  FeeGrantFeeMode,
  FeePayerFeeMode,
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

const MAX_FEE_GRANT_WAIT_MS = 10_000

export const FEE_PAYER_NEEDS_ONE_SIGNATURE =
  'Pass either coSign or feePayerSignature, not both'

export const hasOneFeePayerSignature = ({
  coSign,
  feePayerSignature,
}: {
  readonly coSign?: unknown
  readonly feePayerSignature?: unknown
}): boolean => !coSign !== !feePayerSignature

export const validateFeeMode = ({ account }: TxRun, feeMode: FeeMode): void => {
  if (
    feeMode.type === 'feeGrant' &&
    account.type === 'eip712' &&
    account.signMode === 'aminoJson'
  ) {
    throw invalid('feeMode', 'EIP-712 V1 does not support fee grants. Use V2')
  }

  if (
    feeMode.type === 'feeDelegation' &&
    account.type === 'cosmos' &&
    account.signMode === 'aminoJson'
  ) {
    throw invalid('feeMode', 'Fee delegation does not support Amino signers')
  }

  if (feeMode.type !== 'feePayer') {
    return
  }

  if (!hasOneFeePayerSignature(feeMode)) {
    throw invalid('feeMode', FEE_PAYER_NEEDS_ONE_SIGNATURE)
  }

  if (normalizeAddress(feeMode.feePayer) === account.address) {
    throw invalid('feeMode.feePayer', 'The fee payer is the signer itself')
  }
}

export const validatePresignedTerms = (
  { options: { gas, timeoutHeight } }: TxRun,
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

const areMessagesAllowed = (
  allowedMessages: AllowedMessages,
  msgs: readonly EncodedMsg[],
): boolean =>
  allowedMessages === 'all' ||
  msgs.every(({ typeUrl }) => allowedMessages.includes(typeUrl))

const requestGranter = async (
  run: TxRun,
  { fallbackToDelegation }: FeeGrantFeeMode,
): Promise<string> => {
  const { msgs, network, request, account } = run
  const gateway = requireGateway(run)
  const deadline = Date.now() + MAX_FEE_GRANT_WAIT_MS

  for (;;) {
    const { feeGrant, blockers, retryAfterMs } = await prepareTxPrerequisites(
      gateway,
      {
        requestFeeGrant: true,
        address: account.address,
        chainId: network.chainId,
      },
      request,
    )

    if (feeGrant && areMessagesAllowed(feeGrant.allowedMessages, msgs)) {
      return feeGrant.granter
    }

    const canWait =
      !feeGrant &&
      !fallbackToDelegation &&
      retryAfterMs > 0 &&
      Date.now() + retryAfterMs < deadline

    if (!canWait) {
      throw new GrpcTransportError(
        feeGrant
          ? 'The fee grant does not cover the messages'
          : 'No fee grant is available',
        { code: blockers[0] },
      )
    }

    await sleep(retryAfterMs, request.signal)
  }
}

export const resolveFeeMode = async (
  run: TxRun,
  feeMode: FeeMode,
): Promise<ResolvedFeeMode> => {
  if (feeMode.type !== 'feeGrant') {
    return feeMode
  }

  if (feeMode.granter) {
    return { type: 'direct', granter: normalizeAddress(feeMode.granter) }
  }

  try {
    return { type: 'direct', granter: await requestGranter(run, feeMode) }
  } catch (error) {
    throwIfAborted(run.request.signal)

    if (!feeMode.fallbackToDelegation || !(error instanceof TransportError)) {
      throw error
    }

    const delegation = { type: 'feeDelegation' } as const

    validateFeeMode(run, delegation)

    return delegation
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
