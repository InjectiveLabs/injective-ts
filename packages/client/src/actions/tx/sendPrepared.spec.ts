import { it, vi, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { secp256k1 } from '@noble/curves/secp256k1'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import {
  TxRaw,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { fromPrivateKey } from '../../signers/local.js'
import { testnet, CLIENT_INTERNAL } from '../../types/index.js'
import { encodeProtoMsg } from '../../encoding/encodeProtoMsg.js'
import { tx, send, sendPrepared, SendPreparedError } from './index.js'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  ACCOUNT_NUMBER,
  createTestChain,
} from '../testing.js'
import {
  buildTxRaw,
  buildTxBody,
  buildSignDoc,
  buildAuthInfo,
  computeTxHash,
  computeDirectSignDigest,
} from '../../encoding/index.js'
import {
  ChainError,
  SignerError,
  ValidationError,
  MempoolFullError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
} from '../../errors/index.js'
import type { Signer } from '../../types/index.js'
import type { SendPreparedRequest } from './index.js'

const wallet = await signer.getAccount()
const feePayer = await fromPrivateKey('03'.repeat(32)).getAccount()
const FEE_PAYER_SIGNATURE = new Uint8Array(64).fill(9)

const MSG = encodeProtoMsg({
  type: MsgSend,
  message: {
    toAddress: wallet.address,
    fromAddress: wallet.address,
    amount: [{ denom: 'inj', amount: '1' }],
  },
})

const prepare = ({
  payer,
  sequence = 0n,
  pubKey = wallet.pubKey,
  signerCount = payer ? 2 : 1,
}: {
  readonly payer?: string
  readonly sequence?: bigint
  readonly pubKey?: Uint8Array
  readonly signerCount?: number
} = {}): Uint8Array =>
  buildTxRaw({
    signatures: [],
    bodyBytes: buildTxBody({ msgs: [MSG], memo: 'prepared' }),
    authInfoBytes: buildAuthInfo({
      fee: { payer, gas: 200_000n, amount: [{ denom: 'inj', amount: '5' }] },
      signerInfos: [
        { pubKey, sequence, signMode: 'direct' as const },
        { sequence: 3n, pubKey: feePayer.pubKey, signMode: 'direct' as const },
      ].slice(0, signerCount),
    }),
  })

const MALFORMED = new Uint8Array([0xff])

const rebuild = (change: Partial<TxRaw>): Uint8Array =>
  buildTxRaw({ ...TxRaw.fromBinary(prepare()), ...change })

const unusedSigner: Signer = {
  type: 'cosmos-direct',
  getAccount: () => expect.unreachable(),
  signDirect: () => expect.unreachable(),
}

const ACCEPTED = { txResponse: {} }
const SPONSORED = { payer: feePayer.address }

const isSignedBy = (
  txBytes: Uint8Array,
  pubKey: Uint8Array,
  accountNumber = ACCOUNT_NUMBER,
): boolean => {
  const { signatures, ...content } = TxRaw.fromBinary(txBytes)

  return secp256k1.verify(
    signatures[0]!,
    computeDirectSignDigest(
      buildSignDoc({ ...content, accountNumber, chainId: testnet.chainId }),
    ),
    pubKey,
  )
}

const findSent = ({ calls }: ReturnType<typeof createTestChain>) =>
  calls
    .filter(({ method }) => method === 'BroadcastTx')
    .map(({ request }): Uint8Array => request.txBytes)

const toSequence = (txBytes: Uint8Array): bigint =>
  AuthInfo.fromBinary(TxRaw.fromBinary(txBytes).authInfoBytes).signerInfos[0]!
    .sequence

describe('sendPrepared', () => {
  it.each([
    ['alone', {}, undefined],
    ['next to the fee payer', SPONSORED, FEE_PAYER_SIGNATURE],
  ])(
    'signs exactly what was prepared, %s',
    async (_case, terms, feePayerSignature) => {
      const chain = createTestChain()
      const client = chain.signingClient.extend(tx())
      const txBytes = prepare(terms)

      const receipt = await client.tx.sendPrepared({
        txBytes,
        feePayerSignature,
      })
      const [sent] = findSent(chain)
      const { signatures, ...content } = TxRaw.fromBinary(sent!)

      expect(receipt).toMatchObject({
        height: BLOCK_HEIGHT,
        txHash: computeTxHash(sent!),
      })
      expect({ ...content, signatures: [] }).toEqual(TxRaw.fromBinary(txBytes))
      expect(isSignedBy(sent!, wallet.pubKey)).toBe(true)
      expect(signatures.slice(1)).toEqual(
        feePayerSignature ? [feePayerSignature] : [],
      )
    },
  )

  it.each([
    ['looks up the account number', undefined, 1],
    ['takes the given account number', ACCOUNT_NUMBER, 0],
  ])('%s', async (_case, accountNumber, lookups) => {
    const chain = createTestChain()

    await sendPrepared(chain.connect(), { txBytes: prepare(), accountNumber })

    expect(isSignedBy(findSent(chain)[0]!, wallet.pubKey)).toBe(true)
    expect(chain.methods().filter((name) => name === 'Account')).toHaveLength(
      lookups,
    )
  })

  it('has the next transaction go on from its sequence, once accepted', async () => {
    const chain = createTestChain()
    const client = chain.signingClient.extend(tx())
    const handle = await client.tx.sendPrepared(
      { txBytes: prepare({ sequence: 5n }), accountNumber: ACCOUNT_NUMBER },
      { confirm: 'broadcast' },
    )

    expect(chain.methods()).toEqual(['BroadcastTx'])

    await client.tx.send(MSG, FIXED_TX)

    expect(findSent(chain).map(toSequence)).toEqual([5n, 6n])
    expect(chain.methods()).not.toContain('Account')
    expect((await handle.waitForInclusion()).height).toBe(BLOCK_HEIGHT)
  })

  it.each([
    {
      failure: 'a SequenceMismatchError',
      error: SequenceMismatchError,
      answer: { txResponse: { code: 32, codespace: 'sdk' } },
      isForgotten: true,
    },
    {
      failure: 'an answer that got lost',
      error: AmbiguousBroadcastError,
      answer: new RpcError('gone', 'UNAVAILABLE'),
      isForgotten: true,
    },
    {
      failure: 'a full mempool',
      error: MempoolFullError,
      answer: { txResponse: { code: 20, codespace: 'sdk' } },
      isForgotten: false,
    },
    {
      failure: 'another ChainError',
      error: ChainError,
      answer: { txResponse: { code: 4, codespace: 'sdk' } },
      isForgotten: false,
    },
  ])(
    'sends once after $failure, and forgets the sequence: $isForgotten',
    async ({ error, answer, isForgotten }) => {
      const answers = [ACCEPTED, answer, ACCEPTED]
      const chain = createTestChain({
        BroadcastTx: () => {
          const next = answers.shift()!

          if (next instanceof Error) {
            throw next
          }

          return next
        },
      })
      const onTxRecovery = vi.fn()
      const context = {
        [CLIENT_INTERNAL]: {
          ...chain.connect()[CLIENT_INTERNAL],
          onTxRecovery,
        },
      }
      const sendNext = (sequence: bigint) =>
        sendPrepared(
          context,
          { txBytes: prepare({ sequence }), accountNumber: ACCOUNT_NUMBER },
          { confirm: 'broadcast' },
        )

      await sendNext(5n)

      const reason = await catchError(() => sendNext(6n))

      expect(reason).toBeInstanceOf(error)
      expect(SendPreparedError.isError(reason)).toBe(true)
      expect(onTxRecovery).not.toHaveBeenCalled()
      expect(findSent(chain)).toHaveLength(2)

      await send(context, MSG, { ...FIXED_TX, confirm: 'broadcast' })

      expect(chain.methods().includes('Account')).toBe(isForgotten)
      expect(toSequence(findSent(chain)[2]!)).toBe(isForgotten ? 0n : 6n)
    },
  )

  it('forgets the sequence when it is not seen in a block in time', async () => {
    const chain = createTestChain({
      GetTx: () => {
        throw new RpcError('tx not found', 'NOT_FOUND')
      },
    })
    const context = chain.connect()
    const error = await catchError(() =>
      sendPrepared(
        context,
        { txBytes: prepare(), accountNumber: ACCOUNT_NUMBER },
        { timeout: 5, pollIntervalMs: 1 },
      ),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: computeTxHash(findSent(chain)[0]!) })
    expect(chain.methods()).not.toContain('Account')

    await send(context, MSG, { ...FIXED_TX, confirm: 'broadcast' })

    expect(chain.methods()).toContain('Account')
  })

  it.each<[string, Partial<SendPreparedRequest>, string]>([
    ['nothing', { txBytes: new Uint8Array() }, 'txBytes'],
    ['what is no transaction', { txBytes: MALFORMED }, 'txBytes'],
    [
      'an empty body',
      { txBytes: rebuild({ bodyBytes: new Uint8Array() }) },
      'txBytes',
    ],
    [
      'a malformed body',
      { txBytes: rebuild({ bodyBytes: MALFORMED }) },
      'txBytes',
    ],
    [
      'malformed auth info',
      { txBytes: rebuild({ authInfoBytes: MALFORMED }) },
      'txBytes',
    ],
    ['no signer', { txBytes: prepare({ signerCount: 0 }) }, 'txBytes'],
    [
      'two signers without a signature of the fee payer',
      { txBytes: prepare(SPONSORED) },
      'feePayerSignature',
    ],
    [
      'one signer with a signature of the fee payer',
      {
        feePayerSignature: FEE_PAYER_SIGNATURE,
        txBytes: prepare({ ...SPONSORED, signerCount: 1 }),
      },
      'feePayerSignature',
    ],
    [
      'a signature of the fee payer without a fee payer',
      {
        txBytes: prepare({ signerCount: 2 }),
        feePayerSignature: FEE_PAYER_SIGNATURE,
      },
      'feePayerSignature',
    ],
    [
      'an empty signature of the fee payer',
      { txBytes: prepare(SPONSORED), feePayerSignature: new Uint8Array() },
      'feePayerSignature',
    ],
    ['a negative account number', { accountNumber: -1n }, 'accountNumber'],
  ])('rejects %s before asking anyone', async (_case, request, path) => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      sendPrepared(connect(unusedSigner), { txBytes: prepare(), ...request }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })

  it.each([
    ['confirm', { confirm: 'later' as 'included' }],
    ['timeout', { timeout: -1 }],
    ['signWith', { signWith: 'nobody' as 'wallet' }],
    ['signWith', { signWith: 'session' as const }],
  ])('rejects an unusable %s before asking anyone', async (path, options) => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      sendPrepared(connect(unusedSigner), { txBytes: prepare() }, options),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })

  it.each(['eip712', 'digest'] as const)(
    'rejects a wallet that signs with %s',
    async (mode) => {
      const { calls, connect } = createTestChain()
      const other = fromPrivateKey('01'.repeat(32), { mode })
      const error = await catchError(() =>
        sendPrepared(connect(other), { txBytes: prepare() }),
      )

      expect(error).toBeInstanceOf(ValidationError)
      expect(error).toMatchObject({ issues: [{ path: 'signer' }] })
      expect(calls).toEqual([])
    },
  )

  it('does not sign what was prepared for another account', async () => {
    const { calls, connect } = createTestChain()
    const signDirect = vi.fn()
    const error = await catchError(() =>
      sendPrepared(connect({ ...signer, signDirect }), {
        txBytes: prepare({ pubKey: feePayer.pubKey }),
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: 'txBytes' }] })
    expect(signDirect).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it.each(['bodyBytes', 'authInfoBytes'] as const)(
    'rejects a signer that modifies %s without broadcasting',
    async (field) => {
      const { calls, connect } = createTestChain()
      const edited: Signer = {
        ...signer,
        signDirect: async (address, signDoc) => {
          const result = await signer.signDirect(address, signDoc)

          return {
            ...result,
            signed: {
              ...result.signed,
              [field]: new Uint8Array([...result.signed[field], 0]),
            },
          }
        },
      }
      const error = await catchError(() =>
        sendPrepared(connect(edited), {
          txBytes: prepare(),
          accountNumber: ACCOUNT_NUMBER,
        }),
      )

      expect(error).toBeInstanceOf(SignerError)
      expect(SendPreparedError.isError(error)).toBe(true)
      expect(calls).toEqual([])
    },
  )

  it('rejects a signature that does not match the signer key', async () => {
    const { calls, connect } = createTestChain()
    const otherSigner = fromPrivateKey('04'.repeat(32))
    const otherAccount = await otherSigner.getAccount()
    const mismatched: Signer = {
      ...signer,
      signDirect: async (_address, signDoc) =>
        otherSigner.signDirect(otherAccount.address, signDoc),
    }
    const error = await catchError(() =>
      sendPrepared(connect(mismatched), {
        txBytes: prepare(),
        accountNumber: ACCOUNT_NUMBER,
      }),
    )

    expect(error).toBeInstanceOf(SignerError)
    expect(SendPreparedError.isError(error)).toBe(true)
    expect(calls).toEqual([])
  })
})
