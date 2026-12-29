import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { throwIfAborted } from './async.js'
import { submitInOrder } from './submit.js'
import { missingSession } from './session.js'
import { trackInclusion } from './pipeline.js'
import { askSigner, signDirect } from './signing.js'
import { normalizeAddress } from '../encoding/address.js'
import { emit, startRun, forgetSequence } from './run.js'
import { submitTxBytes, confirmInclusion } from './broadcast.js'
import { verifyCompactSignature } from '../encoding/signature.js'
import {
  buildTxRaw,
  buildSignDoc,
  computeDirectSignDigest,
} from '../encoding/tx.js'
import {
  TxStage,
  SignWith,
  ConfirmMode,
  CLIENT_INTERNAL,
} from '../types/index.js'
import {
  invalid,
  SignerError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
} from '../errors/index.js'
import type { IMessageType } from '@protobuf-ts/runtime'
import type { TxContext } from './run.js'
import type { CosmosAccount } from './signing.js'
import type { BroadcastRawOptions } from './broadcast.js'
import type {
  TxReceipt,
  TxStatusEvent,
  BroadcastHandle,
  CosmosDirectSigner,
} from '../types/index.js'

export type SendPreparedRequest = {
  /**
   * An encoded `TxRaw` whose body and auth info are final. Its signatures are
   * ignored.
   */
  readonly txBytes: Uint8Array
  /**
   * What the fee payer signed in advance. Needs a transaction with a
   * `fee.payer` and with the fee payer as its second signer.
   */
  readonly feePayerSignature?: Uint8Array
  /** Of the account that signs. Looked up when omitted. */
  readonly accountNumber?: bigint
}

/** `timeout` applies to each request, and to the wait for inclusion. */
export type SendPreparedOptions = BroadcastRawOptions & {
  /**
   * Who signs. `session` is the local key of `autosign`, and has to be the
   * signer that the transaction was prepared for. Defaults to `wallet`.
   */
  readonly signWith?: SignWith
  readonly onStatus?: (event: TxStatusEvent) => void
}

type PreparedTx = {
  readonly bodyBytes: Uint8Array
  readonly authInfoBytes: Uint8Array
  readonly sequence: bigint
  readonly pubKey?: Uint8Array
}

const decode = <T extends object>(
  type: IMessageType<T>,
  bytes: Uint8Array,
): T => {
  try {
    return type.fromBinary(bytes)
  } catch (error) {
    throw invalid(
      'txBytes',
      `Expected an encoded TxRaw, but its ${type.typeName} can't be decoded`,
      error,
    )
  }
}

const decodePrepared = ({
  txBytes,
  feePayerSignature,
}: SendPreparedRequest): PreparedTx => {
  const { bodyBytes, authInfoBytes } = decode(TxRaw, txBytes)

  if (bodyBytes.length === 0) {
    throw invalid('txBytes', 'The transaction has no body')
  }

  decode(TxBody, bodyBytes)

  const { fee, signerInfos } = decode(AuthInfo, authInfoBytes)
  const [signerInfo] = signerInfos

  if (!signerInfo) {
    throw invalid('txBytes', 'The transaction names no signer')
  }

  if (feePayerSignature && (!fee?.payer || signerInfos.length !== 2)) {
    throw invalid(
      'feePayerSignature',
      'Only a transaction with a `fee.payer` and two signers takes a ' +
        'signature of the fee payer',
    )
  }

  if (!feePayerSignature && signerInfos.length !== 1) {
    throw invalid(
      'feePayerSignature',
      `The transaction has ${signerInfos.length} signers. Pass the signature ` +
        'of the fee payer',
    )
  }

  const { sequence, publicKey } = signerInfo

  return {
    sequence,
    bodyBytes,
    authInfoBytes,
    ...(publicKey && { pubKey: decode(PubKey, publicKey.value).key }),
  }
}

const requireDirectSigner = (
  { [CLIENT_INTERNAL]: internals }: TxContext,
  { signal, signWith }: SendPreparedOptions,
): (() => Promise<CosmosDirectSigner>) => {
  const { signer, getSessionDirectSigner } = internals

  if (signWith === SignWith.session) {
    if (!getSessionDirectSigner) {
      throw missingSession()
    }

    return () => getSessionDirectSigner({ signal })
  }

  if (signer.type !== 'cosmos-direct') {
    throw invalid(
      'signer',
      `A prepared transaction needs a \`cosmos-direct\` signer, not ` +
        `\`${signer.type}\`. Use one, or \`signWith: 'session'\``,
    )
  }

  return async () => signer
}

const resolveDirectAccount = (
  signer: CosmosDirectSigner,
  signal?: AbortSignal,
): Promise<CosmosAccount> =>
  askSigner(async () => {
    const { address, pubKey } = await signer.getAccount()

    return {
      signer,
      pubKey,
      type: 'cosmos',
      signMode: 'direct',
      address: normalizeAddress(address),
    }
  }, signal)

const isSameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length &&
  left.every((byte, index) => byte === right[index])

export const sendPreparedTransaction = async (
  context: TxContext,
  request: SendPreparedRequest,
  options: SendPreparedOptions = {},
): Promise<TxReceipt | BroadcastHandle> => {
  const { signal, confirm, timeout } = options
  const { accountNumber, feePayerSignature } = request
  const { network } = context[CLIENT_INTERNAL]
  const getSigner = requireDirectSigner(context, options)
  const { pubKey, sequence, ...content } = decodePrepared(request)

  throwIfAborted(signal)

  const account = await resolveDirectAccount(await getSigner(), signal)

  if (pubKey && !isSameBytes(pubKey, account.pubKey)) {
    throw invalid(
      'txBytes',
      `The transaction was prepared for another signer than ${account.address}`,
    )
  }

  const { address } = account
  const run = startRun(context, { account, options, msgs: [] })

  const txHash = await submitInOrder(
    // What was prepared has one sequence only, so it can't be signed again.
    { ...run, takeResync: () => false },
    { addresses: [address] },
    async (reserve) => {
      const signDoc = {
        ...content,
        chainId: network.chainId,
        accountNumber: accountNumber ?? (await reserve(address)).accountNumber,
      }

      emit(run, { stage: TxStage.signing })

      const { signature, ...signed } = await askSigner(
        () => signDirect(account, signDoc),
        signal,
      )

      if (
        !isSameBytes(signed.bodyBytes, content.bodyBytes) ||
        !isSameBytes(signed.authInfoBytes, content.authInfoBytes)
      ) {
        throw new SignerError('The signer modified the prepared transaction')
      }

      verifyCompactSignature(
        computeDirectSignDigest(buildSignDoc(signDoc)),
        signature,
        account.pubKey,
      )

      const hash = await submitTxBytes(
        run,
        buildTxRaw({
          ...content,
          signatures: [
            signature,
            ...(feePayerSignature ? [feePayerSignature] : []),
          ],
        }),
        run.request,
      )

      run.manager.observe(
        network.chainId,
        address,
        signDoc.accountNumber,
        sequence + 1n,
      )

      return hash
    },
  )
  const handle = trackInclusion(context, run, { txHash })

  if (confirm === ConfirmMode.broadcast) {
    return handle
  }

  try {
    return await confirmInclusion(handle, { signal, timeout })
  } catch (error) {
    if (
      error instanceof AmbiguousBroadcastError ||
      error instanceof SequenceMismatchError
    ) {
      forgetSequence(run, address)
    }

    throw error
  }
}
