import { it, vi, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { TxRaw } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { fromPrivateKey } from '../../signers/local.js'
import { encodeProtoMsg } from '../../encoding/encodeProtoMsg.js'
import { computeTxHash, injectiveToEth } from '../../encoding/index.js'
import {
  signer,
  FIXED_TX,
  GAS_USED,
  catchError,
  BLOCK_HEIGHT,
  ACCOUNT_NUMBER,
  createTestChain,
} from '../testing.js'
import {
  ChainError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  AutosignIneligibleError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import {
  tx,
  send,
  fetchTx,
  simulate,
  SendError,
  waitForTx,
  fetchAccount,
  broadcastRaw,
  SimulateError,
  WaitForTxError,
  BroadcastRawError,
  FetchAccountError,
} from './index.js'
import type { Signer, EncodedMsg, SdkMsgLike } from '../../types/index.js'

const { address: SENDER } = await signer.getAccount()
const evmSigner = fromPrivateKey(new Uint8Array(32).fill(1), {
  mode: 'eip712',
  eip712Version: 'v1',
})
const HASH = 'AB'.repeat(32)
const TX_BYTES = TxRaw.toBinary({
  bodyBytes: new Uint8Array(),
  authInfoBytes: new Uint8Array(),
  signatures: [new Uint8Array(64)],
})

const createMsg = (amount: bigint): EncodedMsg =>
  encodeProtoMsg({
    type: MsgSend,
    eip712V1FieldTypes: {},
    aminoType: 'cosmos-sdk/MsgSend',
    message: {
      toAddress: SENDER,
      fromAddress: SENDER,
      amount: [{ denom: 'inj', amount: amount.toString() }],
    },
  })

const MSG_1 = createMsg(1n)
const MSG_2 = createMsg(2n)

const toSdkMsg = (
  { value, typeUrl, toAmino }: EncodedMsg,
  change: Partial<SdkMsgLike> = {},
): SdkMsgLike => ({
  toBinary: () => value,
  toDirectSign: () => ({ type: typeUrl, message: {} }),
  ...(toAmino && { toAmino, toWeb3Gw: () => toAmino().value }),
  ...change,
})

const INVALID_MSGS: readonly (readonly [string, unknown, string])[] = [
  ['no messages', [], 'msgs'],
  [
    'a message that is not encoded',
    [MSG_1, { value: MSG_1.value }],
    'msgs.1.typeUrl',
  ],
  [
    'a message of sdk-ts with a bad type',
    [MSG_1, toSdkMsg({ ...MSG_1, typeUrl: 'a.B' })],
    'msgs.1.typeUrl',
  ],
  [
    'V1 field types that are none',
    { ...MSG_1, eip712V1FieldTypes: 1 },
    'msgs.0.eip712V1FieldTypes',
  ],
  ['a type URL without slash', { ...MSG_1, typeUrl: 'a.B' }, 'msgs.0.typeUrl'],
]

const unusedSigner: Signer = {
  type: 'digest',
  getAccount: () => expect.unreachable(),
  signDigest: () => expect.unreachable(),
}

const aminoSigner: Signer = {
  type: 'cosmos-amino',
  getAccount: () => signer.getAccount(),
  signAmino: () => expect.unreachable(),
}

describe('fetchAccount', () => {
  it('fetches an account, by either form of its address', async () => {
    const { calls, reader } = createTestChain()

    expect(
      await fetchAccount(reader, { address: injectiveToEth(SENDER) }),
    ).toEqual({
      address: SENDER,
      sequence: 0n,
      accountNumber: ACCOUNT_NUMBER,
    })
    expect(calls[0]!.request).toEqual({ address: SENDER })
  })

  it('rejects an invalid address without a request', async () => {
    const { calls, reader } = createTestChain()

    await expect(fetchAccount(reader, { address: '0x12' })).rejects.toThrow(
      ValidationError,
    )
    expect(calls).toEqual([])
  })

  it('has a guard for accounts that nobody controls', async () => {
    const { reader } = createTestChain({
      Account: () => ({
        account: { typeUrl: '/cosmos.auth.v1beta1.ModuleAccount' },
      }),
    })
    const error = await catchError(() =>
      fetchAccount(reader, { address: SENDER }),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(FetchAccountError.isError(error)).toBe(true)
  })
})

describe('fetchTx', () => {
  it('fetches a transaction, also when it failed', async () => {
    const { calls, reader } = createTestChain({
      GetTx: ({ hash }) => ({ txResponse: { txhash: hash, code: 5 } }),
    })

    expect(await fetchTx(reader, { hash: HASH.toLowerCase() })).toMatchObject({
      code: 5,
      txHash: HASH,
    })
    expect(calls[0]!.request).toEqual({ hash: HASH })
  })

  it('reports one that is not in a block', async () => {
    const error = await catchError(() =>
      fetchTx(createTestChain().reader, { hash: HASH }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'NOT_FOUND', txHash: HASH })
  })

  it.each([HASH.slice(1), `0x${HASH}`, 'Z'.repeat(64)])(
    'rejects the hash %j',
    async (hash) => {
      const { calls, reader } = createTestChain()

      await expect(fetchTx(reader, { hash })).rejects.toThrow(ValidationError)
      await expect(waitForTx(reader, { hash })).rejects.toThrow(ValidationError)
      expect(calls).toEqual([])
    },
  )
})

describe('waitForTx', () => {
  it('waits until the transaction is in a block', async () => {
    let attempts = 0
    const { reader } = createTestChain({
      GetTx: ({ hash }) => {
        attempts++

        if (attempts < 3) {
          throw new RpcError('tx not found', 'NOT_FOUND')
        }

        return { txResponse: { txhash: hash, height: BLOCK_HEIGHT } }
      },
    })
    const receipt = await waitForTx(
      reader,
      { hash: HASH.toLowerCase() },
      { pollIntervalMs: 1 },
    )

    expect(receipt).toMatchObject({ txHash: HASH, height: BLOCK_HEIGHT })
    expect(attempts).toBe(3)
  })

  it('throws when it failed or takes too long', async () => {
    const failed = createTestChain({
      GetTx: ({ hash }) => ({
        txResponse: { txhash: hash, code: 5, codespace: 'bank' },
      }),
    })
    const errors = await Promise.all([
      catchError(() => waitForTx(failed.reader, { hash: HASH })),
      catchError(() =>
        waitForTx(
          createTestChain().reader,
          { hash: HASH },
          { timeout: 5, pollIntervalMs: 1 },
        ),
      ),
    ])

    expect(errors[0]).toBeInstanceOf(ChainError)
    expect(errors[1]).toBeInstanceOf(TimeoutError)
    expect(errors.every(WaitForTxError.isError)).toBe(true)
  })

  it.each([0, NaN, Infinity])(
    'rejects %d as poll interval and as timeout',
    async (value) => {
      const { calls, reader } = createTestChain()
      const { waitForInclusion } = await broadcastRaw(
        createTestChain().reader,
        { txBytes: TX_BYTES },
        { confirm: 'broadcast' },
      )

      for (const options of [{ timeout: value }, { pollIntervalMs: value }]) {
        await expect(
          waitForTx(reader, { hash: HASH }, options),
        ).rejects.toThrow(ValidationError)
        await expect(waitForInclusion(options)).rejects.toThrow(ValidationError)
      }

      expect(calls).toEqual([])
    },
  )
})

describe('broadcastRaw', () => {
  it('resolves with the receipt once included', async () => {
    const { calls, reader } = createTestChain()

    expect(await broadcastRaw(reader, { txBytes: TX_BYTES })).toMatchObject({
      height: BLOCK_HEIGHT,
      txHash: computeTxHash(TX_BYTES),
    })
    expect(calls[0]!.request.txBytes).toEqual(TX_BYTES)
  })

  it('resolves with a handle once accepted', async () => {
    const chain = createTestChain()
    const handle = await broadcastRaw(
      chain.reader,
      { txBytes: TX_BYTES },
      { confirm: 'broadcast' },
    )

    expect(chain.methods()).toEqual(['BroadcastTx'])
    expect((await handle.waitForInclusion()).txHash).toBe(handle.txHash)
  })

  it('rejects an empty transaction without sending', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      broadcastRaw(reader, { txBytes: new Uint8Array() }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(BroadcastRawError.isError(error)).toBe(true)
    expect(calls).toEqual([])
  })

  it('rejects invalid options without sending', async () => {
    const { calls, reader } = createTestChain()
    const confirm = 'later' as 'included'

    for (const options of [{ confirm }, { timeout: -1 }]) {
      await expect(
        broadcastRaw(reader, { txBytes: TX_BYTES }, options),
      ).rejects.toThrow(ValidationError)
    }

    expect(calls).toEqual([])
  })
})

describe('simulate', () => {
  it('takes messages of sdk-ts', async () => {
    const { signingClient } = createTestChain()

    expect(
      await signingClient.extend(tx()).tx.simulate([toSdkMsg(MSG_1), MSG_2]),
    ).toMatchObject({ gasUsed: GAS_USED })
  })

  it('estimates the gas and the fee, without sending', async () => {
    const chain = createTestChain()
    const scope = chain.signingClient.extend(tx()).tx
    const result = await scope.simulate([MSG_1, MSG_2], {
      gas: { price: 2n },
    })

    expect(result).toEqual({
      gasUsed: GAS_USED,
      gasWanted: 1n,
      gasLimit: 120_000n,
      fee: { gas: 120_000n, amount: [{ denom: 'inj', amount: '240000' }] },
    })
    expect(chain.accepted).toEqual([])
  })

  it('has a guard for the errors of autosign', async () => {
    const ineligible = new AutosignIneligibleError('No grant covers it')
    const context = createTestChain().connect()
    const error = await catchError(() =>
      simulate(
        {
          [CLIENT_INTERNAL]: {
            ...context[CLIENT_INTERNAL],
            txRouter: () => Promise.reject(ineligible),
          },
        },
        MSG_1,
      ),
    )

    expect(error).toBe(ineligible)
    expect(SimulateError.isError(error)).toBe(true)
  })

  it('rejects invalid input without a request', async () => {
    const { calls, connect } = createTestChain()
    const context = connect(unusedSigner)
    const errors = [
      await catchError(() => simulate(context, { ...MSG_1, typeUrl: 'a.B' })),
      await catchError(() =>
        simulate(context, MSG_1, { gas: { adjustment: NaN } }),
      ),
    ]

    expect(errors).toMatchObject([
      { issues: [{ path: 'msgs.0.typeUrl' }] },
      { issues: [{ path: 'gas.adjustment' }] },
    ])
    expect(calls).toEqual([])
  })
})

describe('send', () => {
  it('takes messages of sdk-ts, alone or among encoded ones', async () => {
    const chain = createTestChain()
    const scope = chain.signingClient.extend(tx()).tx

    await scope.send(toSdkMsg(MSG_1), FIXED_TX)
    await scope.send([MSG_1, toSdkMsg(MSG_2)], FIXED_TX)

    expect(chain.accepted.map(({ body }) => body.messages)).toEqual(
      [[MSG_1], [MSG_1, MSG_2]].map((msgs) =>
        msgs.map(({ typeUrl, value }) => ({ typeUrl, value })),
      ),
    )
  })

  it('keeps everything that EIP-712 V1 needs', async () => {
    const { calls, connect } = createTestChain()
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const context = connect({ ...evmSigner, signTypedData })
    const typed = {
      ...MSG_1,
      eip712V1FieldTypes: { height: 'int64' },
      toAmino: () => ({ type: 'a', value: { height: '1' } }),
    }

    await send(context, typed, FIXED_TX)
    await send(
      context,
      { ...typed, toEip712: () => ({ type: 'a', value: { height: '2' } }) },
      FIXED_TX,
    )

    expect(signTypedData.mock.calls).toMatchObject(
      ['1', '2'].map((height) => [
        {
          message: { msgs: [{ type: 'a', value: { height } }] },
          types: { MsgValue: [{ name: 'height', type: 'int64' }] },
        },
      ]),
    )

    calls.length = 0

    const reason = 'it has a decimal field'

    await expect(
      send(context, { ...typed, eip712V1UnsupportedReason: reason }, FIXED_TX),
    ).rejects.toThrow(reason)
    expect(calls).toEqual([])
    expect(signTypedData).toHaveBeenCalledTimes(2)
  })

  describe('a message with an EIP-712 V1 encoding of its own', () => {
    const toAmino = () => {
      throw new Error('no Amino')
    }
    const toEip712 = () => MSG_1.toAmino!()

    it.each<[string, Partial<SdkMsgLike>]>([
      ['throws', { toAmino }],
      ['is missing', { toAmino: undefined }],
    ])('is sent with V1 when its toAmino %s', async (_case, change) => {
      const { accepted, connect } = createTestChain()
      const signTypedData = vi.fn(evmSigner.signTypedData)
      const msg = toSdkMsg(MSG_1, { ...change, toEip712 })

      await send(connect({ ...evmSigner, signTypedData }), msg, FIXED_TX)

      expect(accepted).toHaveLength(1)
      expect(signTypedData.mock.calls).toMatchObject([
        [{ message: { msgs: [toEip712()] } }],
      ])
    })

    it.each<[string, Signer, Partial<SdkMsgLike>, string]>([
      [
        'Amino, with a toAmino that throws',
        aminoSigner,
        { toAmino },
        'no Amino',
      ],
      [
        'Amino, without a toAmino',
        aminoSigner,
        { toAmino: undefined },
        'has no Amino encoding',
      ],
      [
        'V1, with a toEip712 that throws',
        { ...evmSigner, signTypedData: () => expect.unreachable() },
        {
          toEip712: () => {
            throw new Error('no V1')
          },
        },
        'no V1',
      ],
      [
        'V1, with a toEip712Types that throws',
        { ...evmSigner, signTypedData: () => expect.unreachable() },
        {
          toEip712Types: () => {
            throw new Error('no V1 types')
          },
        },
        'no V1 types',
      ],
    ])(
      'is rejected before any request: %s',
      async (_case, wallet, change, reason) => {
        const { calls, connect } = createTestChain()
        const msg = toSdkMsg(MSG_1, { toEip712, ...change })
        const error = await catchError(() =>
          send(connect(wallet), msg, FIXED_TX),
        )

        expect(error).toBeInstanceOf(ValidationError)
        expect(error).toMatchObject({ issues: [{ path: 'msgs.0' }] })
        expect((error as Error).message).toContain(reason)
        expect(calls).toEqual([])
      },
    )
  })

  it('puts every message in one transaction', async () => {
    const chain = createTestChain()
    const scope = chain.signingClient.extend(tx()).tx
    const receipt = await scope.send([MSG_1, MSG_2], FIXED_TX)

    expect(chain.accepted).toHaveLength(1)
    expect(chain.accepted[0]!.hash).toBe(receipt.txHash)
    expect(chain.accepted[0]!.body.messages).toEqual(
      [MSG_1, MSG_2].map(({ typeUrl, value }) => ({ typeUrl, value })),
    )
  })

  it('accepts a single message, and resolves early', async () => {
    const chain = createTestChain()
    const handle = await send(chain.connect(), MSG_1, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(chain.accepted[0]!.body.messages).toHaveLength(1)
    expect(chain.methods()).not.toContain('GetTx')
    expect((await handle.waitForInclusion()).height).toBe(BLOCK_HEIGHT)
  })

  it.each(INVALID_MSGS)('rejects %s', async (_case, msgs, path) => {
    const onStatus = vi.fn()
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      send(connect(unusedSigner), msgs as EncodedMsg[], { onStatus }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(SendError.isError(error)).toBe(true)
    expect(calls).toEqual([])
    expect(onStatus).not.toHaveBeenCalled()
  })

  it('rejects invalid options without a request', async () => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      send(connect(unusedSigner), MSG_1, { gas: { adjustment: NaN } }),
    )

    expect(error).toMatchObject({ issues: [{ path: 'gas.adjustment' }] })
    expect(calls).toEqual([])
  })
})

describe('tx', () => {
  it('only reads and broadcasts without a signer', async () => {
    const scope = createTestChain().client.extend(tx())
    const { txHash } = await scope.tx.broadcastRaw({ txBytes: TX_BYTES })

    expect(await scope.tx.fetchTx({ hash: txHash })).toMatchObject({ txHash })
    expect(scope.tx).not.toHaveProperty('send')
    expect(scope.tx).not.toHaveProperty('simulate')
  })
})
