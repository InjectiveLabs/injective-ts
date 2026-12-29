import { fromPrivateKey } from '@injectivelabs/client/local'
import { vi, it, expect, describe, afterEach, beforeEach } from 'vitest'
import {
  FeeGrantError,
  ValidationError,
  createBaseClient,
  GrpcTransportError,
  UnexpectedResponseError,
} from '@injectivelabs/client'
import {
  rfq,
  NoQuotesError,
  RfqRefusedError,
  TradeSignedError,
  QuotesExpiredError,
  RfqSetupRequiredError,
  isDefinitelyNotExecuted,
  SettlementUncertainError,
  experimental_tradeSigned,
} from '@injectivelabs/client/rfq'
import { catchError } from '../actions/testing.js'
import { HEIGHT, PRIMARY, PRIVATE_KEY } from '../client/fakeNode.js'
import {
  fail,
  LONG,
  MAKER,
  settle,
  RELAYER,
  createWorld,
  createFillEvent,
  recoverRequestSigner,
} from './testing.js'

const HASH = 'AB'.repeat(32)
const CLIENT_ID = 'f3b7c1de-6d4e-4a55-9c0b-2f2f1c6a9d10'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

type Answer = object | ReturnType<typeof fail>

const answer = (value: Answer, request: any) =>
  typeof value === 'function' ? value(request) : value

const createDesk = ({
  tx = { code: 0 },
  created = { status: 'submitted', txHash: HASH },
  polls = [{ status: 'completed', txHash: HASH }],
  ...handlers
}: {
  readonly tx?: object
  readonly created?: Answer
  readonly polls?: readonly Answer[]
  readonly [method: string]: any
} = {}) => {
  const requests: any[] = []
  const looked: string[] = []
  const createEvents = () =>
    requests
      .slice(-1)
      .map(({ signedRequest }) =>
        createFillEvent({ request_id: signedRequest.requestId.slice(2) }),
      )
  const world = createWorld({
    handlers: {
      GetTx: ({ hash }) => ({
        txResponse: {
          events: createEvents(),
          ...tx,
          txhash: hash,
          height: HEIGHT,
        },
      }),
      CreateSignedRfqSettlement: ({ request }) => {
        requests.push(request)

        return answer(created, request)
      },
      GetSettlement: ({ id }) => {
        looked.push(id)

        const poll = polls[Math.min(looked.length, polls.length) - 1]!

        return answer(
          typeof poll === 'function'
            ? poll
            : { settlement: undefined, ...poll },
          id,
        )
      },
      ...handlers,
    },
  })

  return { ...world, looked, requests }
}

describe('experimental_tradeSigned', () => {
  it('trades with one signature of the wallet', async () => {
    const { client, primary, requests, accepted } = createDesk()
    const now = Date.now()
    const result = await settle(
      client.rfq.experimental_tradeSigned(
        {
          ...LONG,
          cid: 'mine',
          quantity: '10.50',
          maxFeeRate: '0.001',
          subaccountNonce: 1,
        },
        { clientId: CLIENT_ID },
      ),
    )
    const [{ signedRequest, ...request }] = requests

    expect(result).toMatchObject({
      txHash: HASH,
      averagePrice: '25',
      filledQuantity: '10',
      receipt: { code: 0, txHash: HASH },
    })
    expect(request).toMatchObject({
      cid: 'mine',
      clientId: CLIENT_ID,
      quoteWaitTimeMs: 1_000n,
    })
    expect(signedRequest).toMatchObject({
      cid: 'mine',
      margin: '50',
      taker: PRIMARY,
      quantity: '10.5',
      schemaVersion: 2,
      evmChainId: 11155111n,
      maxFeeRate: '0.001',
      subaccountNonce: 1,
      maxTotalTakerFunds: '',
      allowedRelayer: RELAYER,
      minTotalFillQuantity: '10.5',
      requestId: expect.stringMatching(/^0x[0-9a-f]{64}$/),
    })
    expect(signedRequest.deadlineMs - signedRequest.createdAtMs).toBe(10_000n)
    expect(Number(signedRequest.createdAtMs)).toBeGreaterThanOrEqual(now)
    expect(await recoverRequestSigner(requests[0])).toBe(PRIMARY)
    expect(primary.signTypedData).toHaveBeenCalledOnce()
    expect(accepted).toEqual([])
  })

  it('is signed by a session that was authorized to', async () => {
    const world = createDesk()
    const { sessionAddress, client } = await world.connectSession()

    vi.useRealTimers()
    await client.rfq.experimental_tradeSigned(LONG)

    expect(await recoverRequestSigner(world.requests[0])).toBe(sessionAddress)
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('goes on after a failed transaction, which is not final', async () => {
    const failed = { status: 'pending', txHash: 'CD'.repeat(32) }
    const { client, looked, requests } = createDesk({
      created: failed,
      polls: [failed, failed, { status: 'completed', txHash: HASH }],
      GetTx: ({ hash }: { readonly hash: string }) => ({
        txResponse: {
          txhash: hash,
          height: HEIGHT,
          code: hash === HASH ? 0 : 5,
          events: [
            createFillEvent({
              request_id: requests[0].signedRequest.requestId.slice(2),
            }),
          ],
        },
      }),
    })
    const { txHash } = await settle(client.rfq.experimental_tradeSigned(LONG))

    expect(txHash).toBe(HASH)
    expect(looked).toHaveLength(3)
  })

  it('looks for the settlement when the answer is lost', async () => {
    const { client, looked, requests } = createDesk({
      created: fail(14, 'lost'),
      polls: [fail(14), { status: 'completed', txHash: HASH }],
    })
    const { filledQuantity } = await settle(
      client.rfq.experimental_tradeSigned(LONG),
    )

    expect(filledQuantity).toBe('10')
    expect(requests).toHaveLength(1)
    expect(new Set(looked)).toEqual(new Set([requests[0].clientId]))
  })

  it.each([
    [NoQuotesError, fail(5, 'no quotes received within wait time')],
    [
      QuotesExpiredError,
      fail(3, 'all received quotes expired before processing'),
    ],
    [RfqRefusedError, fail(3, 'invalid market')],
    [NoQuotesError, { status: 'failed', error: 'no valid quotes received' }],
    [QuotesExpiredError, { status: 'expired' }],
    [RfqRefusedError, { status: 'failed', error: 'reverted' }],
  ])('is a %o when the server is sure', async (errorClass, created) => {
    const { client } = createDesk({ created })
    const error = await catchError(() =>
      settle(client.rfq.experimental_tradeSigned(LONG)),
    )

    expect(error).toBeInstanceOf(errorClass)
    expect(TradeSignedError.isError(error)).toBe(true)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
  })

  it('tells which grants are missing', async () => {
    const { client } = createDesk({
      created: fail(
        9,
        'taker is missing required authz grants to the RFQ contract',
      ),
    })
    const error = await catchError(() =>
      settle(client.rfq.experimental_tradeSigned(LONG)),
    )

    expect(error).toBeInstanceOf(RfqSetupRequiredError)
    expect(error).toMatchObject({ missing: [{ type: 'grant' }, {}] })
    expect(isDefinitelyNotExecuted(error)).toBe(true)
  })

  it('names the grant that another subaccount needs', async () => {
    const { client } = createDesk({
      created: fail(3, 'taker is missing required authz grants: [...]'),
    })
    const error = await catchError(() =>
      settle(
        client.rfq.experimental_tradeSigned({ ...LONG, subaccountNonce: 1 }),
      ),
    )

    expect(error).toMatchObject({
      missing: [{}, {}, { msgTypeUrl: '/injective.exchange.v2.MsgWithdraw' }],
    })
  })

  it.each([
    ['says so', fail(6, 'already exists with a different payload')],
    ['does not answer', fail(14, 'lost')],
  ])(
    'does not take the fills of an earlier request when the server %s',
    async (_name, created) => {
      const { client } = createDesk({
        created,
        tx: {
          code: 0,
          events: [createFillEvent({ request_id: 'ab'.repeat(32) })],
        },
      })
      const error = await catchError(() =>
        settle(
          client.rfq.experimental_tradeSigned(LONG, { clientId: CLIENT_ID }),
        ),
      )

      expect(error).toBeInstanceOf(RfqRefusedError)
      expect(error).toMatchObject({
        message: expect.stringMatching(/clientId/),
      })
      expect(isDefinitelyNotExecuted(error)).toBe(true)
    },
  )

  it('does not guess whose fills they are when the contract does not say', async () => {
    const { client } = createDesk({
      tx: { code: 0, events: [createFillEvent()] },
    })
    const error = await catchError(() =>
      settle(client.rfq.experimental_tradeSigned(LONG)),
    )

    expect(error).toBeInstanceOf(SettlementUncertainError)
    expect(isDefinitelyNotExecuted(error)).toBe(false)
  })

  it.each([
    ['submitted', [{ status: 'submitted' }]],
    ['pending', [{ status: 'pending' }]],
    ['unreachable', [fail(14)]],
    ['completed without a transaction', [{ status: 'completed' }]],
  ])('does not guess when it stays %s', async (_name, polls) => {
    const started = Date.now()
    const { client } = createDesk({ polls, created: fail(14, 'lost') })
    const error = await catchError(() =>
      settle(
        client.rfq.experimental_tradeSigned(LONG, { clientId: CLIENT_ID }),
      ),
    )

    expect(error).toBeInstanceOf(SettlementUncertainError)
    expect(error).toMatchObject({ clientId: CLIENT_ID })
    expect(isDefinitelyNotExecuted(error)).toBe(false)
    expect(Date.now() - started).toBeGreaterThan(25_000)
  })

  it.each([
    ['answers with a hash that is none', { status: 'submitted', txHash: '?' }],
    [
      'fails with the text of a rejection',
      fail(2, 'account sequence mismatch, expected 9, got 5'),
    ],
  ])('does not guess when the server %s', async (_what, answered) => {
    const { client } = createDesk({ created: answered, polls: [answered] })
    const error = await catchError(() =>
      settle(
        client.rfq.experimental_tradeSigned(LONG, { clientId: CLIENT_ID }),
      ),
    )

    expect(error).toBeInstanceOf(SettlementUncertainError)
    expect(isDefinitelyNotExecuted(error)).toBe(false)
  })

  it('is certain once an expired request is unknown to the server', async () => {
    const { client, looked } = createDesk({
      polls: [fail(5, 'unknown')],
      created: fail(14, 'lost'),
    })
    const error = await catchError(() =>
      settle(client.rfq.experimental_tradeSigned(LONG)),
    )

    expect(error).toBeInstanceOf(RfqRefusedError)
    expect(looked.length).toBeGreaterThan(10)
  })

  it('stays uncertain when it is aborted after it was sent', async () => {
    const controller = new AbortController()
    const { client } = createDesk({
      polls: [{ status: 'pending' }],
      created: { status: 'pending' },
      GetSettlement: () => {
        controller.abort()

        return { status: 'pending' }
      },
    })
    const error = await catchError(() =>
      settle(
        client.rfq.experimental_tradeSigned(LONG, {
          clientId: CLIENT_ID,
          signal: controller.signal,
        }),
      ),
    )

    expect(error).toBeInstanceOf(SettlementUncertainError)
    expect(error).toMatchObject({ clientId: CLIENT_ID })
  })

  it('does not send what expired while it was signed', async () => {
    const { client, primary, requests } = createDesk()
    const { signTypedData } = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

    primary.signTypedData.mockImplementationOnce(async (typedData) => {
      vi.setSystemTime(Date.now() + 10_001)

      return signTypedData(typedData)
    })

    await expect(
      settle(client.rfq.experimental_tradeSigned(LONG)),
    ).rejects.toThrow(QuotesExpiredError)
    expect(requests).toEqual([])
  })

  it.each([
    [{ quantity: '0' }, {}],
    [{ margin: undefined }, {}],
    [{ minFillQuantity: '11' }, {}],
    [{ unfilledAction: { type: 'market' } }, {}],
    [{}, { clientId: 'mine' }],
    [{}, { expiresInMs: 30_001 }],
    [{}, { quotesWaitMs: 5_001 }],
  ])('rejects %o with %o before it asks to sign', async (fields, options) => {
    const { client, primary } = createDesk()

    await expect(
      settle(
        client.rfq.experimental_tradeSigned(
          { ...LONG, ...(fields as object) },
          options,
        ),
      ),
    ).rejects.toThrow(ValidationError)
    expect(primary.signTypedData).not.toHaveBeenCalled()
  })

  it.each([
    [UnexpectedResponseError, { contractAddress: MAKER }],
    [ValidationError, { evmChainIds: [1n] }],
  ])(
    'is a %o when the server settles elsewhere',
    async (errorClass, fields) => {
      const { client, primary } = createDesk({
        GetSignedRfqConfig: () => ({
          maxTtlMs: 30_000n,
          maxQuoteWaitMs: 5_000n,
          evmChainIds: [1439n],
          allowedRelayer: RELAYER,
          contractAddress: 'inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk',
          ...fields,
        }),
      })

      await expect(
        settle(client.rfq.experimental_tradeSigned(LONG)),
      ).rejects.toThrow(errorClass)
      expect(primary.signTypedData).not.toHaveBeenCalled()
    },
  )

  it('can not be signed by a Cosmos wallet without a session', async () => {
    const { reader } = createDesk()
    const { getAccount, ...direct } = fromPrivateKey(PRIVATE_KEY)

    for (const signer of [
      { ...direct, getAccount },
      {
        getAccount,
        type: 'cosmos-amino' as const,
        signAmino: () => expect.unreachable(),
      },
    ]) {
      await expect(
        settle(experimental_tradeSigned(reader.withSigner(signer), LONG)),
      ).rejects.toThrow(ValidationError)
    }
  })
})

describe('settlements', () => {
  it('can be found again', async () => {
    const { reader, looked } = createDesk({
      polls: [
        { status: 'pending' },
        { status: 'completed', rfqId: 11n, txHash: HASH },
        { status: 'not_found' },
        fail(5),
        { status: 'surprise' },
      ],
    })
    const find = () =>
      reader.rfq.experimental_fetchSettlement({ clientId: CLIENT_ID })

    expect(await find()).toEqual({ status: 'pending' })
    expect(await find()).toEqual({
      rfqId: 11n,
      txHash: HASH,
      status: 'completed',
    })
    expect(await find()).toBeUndefined()
    expect(await find()).toBeUndefined()
    await expect(find()).rejects.toThrow(UnexpectedResponseError)
    expect(new Set(looked)).toEqual(new Set([CLIENT_ID]))
  })

  it('can be followed', async () => {
    const { reader } = createWorld({
      streams: {
        StreamSettlement: ({ id }, send) => {
          expect(id).toBe(CLIENT_ID)
          send({ status: 'submitted', txHash: HASH })
          send({ status: 'completed', txHash: HASH, rfqId: 11n })
        },
      },
    })
    const statuses = []

    for await (const { status } of reader.rfq.experimental_subscribeSettlement({
      clientId: CLIENT_ID,
    })) {
      statuses.push(status)

      if (status === 'completed') {
        break
      }
    }

    expect(statuses).toEqual(['submitted', 'completed'])
  })
})

describe('isDefinitelyNotExecuted', () => {
  it('is only sure of what it knows', () => {
    expect(
      isDefinitelyNotExecuted(
        new FeeGrantError('no grant', { reason: 'rejected' }),
      ),
    ).toBe(true)
    expect(isDefinitelyNotExecuted(new GrpcTransportError('lost'))).toBe(false)
    expect(isDefinitelyNotExecuted(new Error('?'))).toBe(false)
  })
})

describe('the extension', () => {
  it('has no way to trade without a signer', () => {
    const reader = createBaseClient().extend(rfq())

    // @ts-expect-error: needs a signer
    expect(reader.rfq.setTpSl).toBeUndefined()
    // @ts-expect-error: needs a signer
    expect(reader.rfq.experimental_tradeSigned).toBeUndefined()
  })
})
