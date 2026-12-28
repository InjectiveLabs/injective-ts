import { it, vi, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { TxRaw } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { prepareSend } from '../bank/index.js'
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
  InjectiveClientError,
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
import type { Signer, EncodedMsg } from '../../types/index.js'

const { address: SENDER } = await signer.getAccount()
const HASH = 'AB'.repeat(32)
const TX_BYTES = TxRaw.toBinary({
  bodyBytes: new Uint8Array(),
  authInfoBytes: new Uint8Array(),
  signatures: [new Uint8Array(64)],
})

const createMsg = (amount: bigint) =>
  prepareSend(createTestChain().reader, {
    amount,
    to: SENDER,
    from: SENDER,
    denom: 'inj',
  })

const MSG_1 = await createMsg(1n)
const MSG_2 = await createMsg(2n)

const INVALID_MSGS: readonly (readonly [string, unknown, string])[] = [
  ['no messages', [], 'msgs'],
  ['nothing', undefined, 'msgs.0'],
  [
    'a message that is not encoded',
    [MSG_1, { value: MSG_1.value }],
    'msgs.1.typeUrl',
  ],
  ['a type URL without slash', { ...MSG_1, typeUrl: 'a.B' }, 'msgs.0.typeUrl'],
]

const unusedSigner: Signer = {
  type: 'digest',
  getAccount: () => expect.unreachable(),
  signDigest: () => expect.unreachable(),
}

describe('fetchAccount', () => {
  it.each([SENDER, injectiveToEth(SENDER)])('fetches %s', async (address) => {
    const { reader } = createTestChain()

    expect(await fetchAccount(reader, { address })).toEqual({
      address: SENDER,
      sequence: 0n,
      accountNumber: ACCOUNT_NUMBER,
    })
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
    expect(FetchAccountError.isError(new InjectiveClientError('other'))).toBe(
      false,
    )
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

  it.each(['', HASH.slice(1), `0x${HASH}`, 'Z'.repeat(64)])(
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

  it.each([0, -1, NaN, Infinity])(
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

  it.each([
    { txBytes: new Uint8Array() },
    { txBytes: '0a' as unknown as Uint8Array },
  ])('rejects %j without sending', async (request) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() => broadcastRaw(reader, request))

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
  it('estimates the gas and the fee, without sending', async () => {
    const chain = createTestChain()
    const result = await simulate(chain.connect(), [MSG_1, MSG_2], {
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

  it('recognizes the errors of autosign', () => {
    expect(SimulateError.isError(new AutosignIneligibleError('x'))).toBe(true)
  })

  it.each(INVALID_MSGS)('rejects %s', async (_case, msgs, path) => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      simulate(connect(unusedSigner), msgs as EncodedMsg[]),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })

  it('rejects invalid options without a request', async () => {
    const { calls, connect } = createTestChain()
    const context = connect(unusedSigner)
    const options = { gas: { adjustment: NaN } }
    const errors = await Promise.all([
      catchError(() => simulate(context, MSG_1, options)),
      catchError(() => send(context, MSG_1, options)),
    ])

    for (const error of errors) {
      expect(error).toMatchObject({ issues: [{ path: 'gas.adjustment' }] })
    }

    expect(calls).toEqual([])
  })
})

describe('send', () => {
  it('puts every message in one transaction', async () => {
    const chain = createTestChain()
    const receipt = await send(chain.connect(), [MSG_1, MSG_2], FIXED_TX)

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
})

describe('tx', () => {
  const READ_ACTIONS = ['broadcastRaw', 'fetchAccount', 'fetchTx', 'waitForTx']

  it('only reads and broadcasts without a signer', async () => {
    const scope = tx()(createTestChain().reader)
    const { txHash } = await scope.tx.broadcastRaw({ txBytes: TX_BYTES })

    expect(Object.keys(scope)).toEqual(['tx'])
    expect(Object.keys(scope.tx).sort()).toEqual(READ_ACTIONS)
    expect(await scope.tx.fetchTx({ hash: txHash })).toMatchObject({ txHash })
  })

  it('signs with a signer', async () => {
    const chain = createTestChain()
    const scope = tx()(chain.connect())

    await scope.tx.send([MSG_1, MSG_2], FIXED_TX)

    expect(Object.keys(scope.tx).sort()).toEqual(
      [...READ_ACTIONS, 'send', 'simulate'].sort(),
    )
    expect(chain.accepted[0]!.body.messages).toHaveLength(2)
  })
})
