import { autosign } from '@injectivelabs/client/autosign'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { vi, it, expect, describe, afterEach, beforeEach } from 'vitest'
import {
  StreamError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  AmbiguousBroadcastError,
} from '@injectivelabs/client'
import {
  SetTpSlError,
  RfqRefusedError,
  rfqSessionGrants,
  TpSlIncompleteError,
  RfqSetupRequiredError,
  isDefinitelyNotExecuted,
} from '@injectivelabs/client/rfq'
import { catchError } from '../actions/testing.js'
import { PRIMARY, PRIVATE_KEY, isSignedByWallet } from '../client/fakeNode.js'
import {
  fail,
  MAKER,
  MARKET,
  settle,
  createWorld,
  OTHER_MARKET,
  RFQ_CONTRACT,
  createTpSlOrder,
} from './testing.js'

const DAY = 24 * 3_600_000

const PAIR = {
  marketId: MARKET,
  quantity: '10.0',
  positionDirection: 'long',
  takeProfit: { triggerPrice: '30', worstPrice: '29', minFillQuantity: '1' },
  stopLoss: { triggerPrice: '20', worstPrice: '18', minFillQuantity: '1' },
} as const

const CANCEL = {
  contract: RFQ_CONTRACT,
  msg: { cancel_intent_lane: { market_id: MARKET, subaccount_nonce: 0 } },
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

const createReadyWorld = async (
  settings?: Parameters<typeof createWorld>[0],
) => {
  const world = createWorld(settings)

  await settle(world.grantTrading())

  return world
}

const readPending = (orders: readonly any[]) =>
  orders.filter(({ status }) => status === 'pending_trigger')

describe('setTpSl', () => {
  it('places both sides with two signatures of the wallet', async () => {
    const world = await createReadyWorld()
    const { client, orders, primary } = world
    const result = await settle(client.rfq.setTpSl(PAIR))

    expect(orders).toMatchObject([
      {
        signedBy: PRIMARY,
        quantity: '10',
        direction: 'short',
        worstPrice: '29',
        triggerPrice: '30',
        triggerType: 'mark_price_gte',
      },
      {
        signedBy: PRIMARY,
        direction: 'short',
        worstPrice: '18',
        triggerPrice: '20',
        triggerType: 'mark_price_lte',
      },
    ])
    expect(result).toEqual({
      stopLoss: { rfqId: orders[1].rfqId, expiresAt: expect.any(Date) },
      takeProfit: { rfqId: orders[0].rfqId, expiresAt: expect.any(Date) },
    })
    expect(orders[0].rfqId).not.toBe(orders[1].rfqId)
    expect(
      Math.round((result.stopLoss!.expiresAt.getTime() - Date.now()) / DAY),
    ).toBe(90)
    expect(primary.signTypedData).toHaveBeenCalledTimes(2)
    expect(world.accepted).toHaveLength(1)
  })

  it('closes a short the other way round', async () => {
    const { client, orders } = await createReadyWorld()

    await settle(
      client.rfq.setTpSl({
        ...PAIR,
        expiresInMs: DAY,
        positionDirection: 'short',
        takeProfit: PAIR.stopLoss,
        stopLoss: PAIR.takeProfit,
      }),
    )

    expect(orders).toMatchObject([
      { direction: 'long', triggerPrice: '20', triggerType: 'mark_price_lte' },
      { direction: 'long', triggerPrice: '30', triggerType: 'mark_price_gte' },
    ])
    expect(await client.rfq.listTpSl().firstPage()).toMatchObject({
      items: [
        { side: 'takeProfit', positionDirection: 'short' },
        { side: 'stopLoss', positionDirection: 'short' },
      ],
    })
  })

  it('replaces the former pair, also with only one side', async () => {
    const world = await createReadyWorld()
    const { client, orders } = world

    await settle(client.rfq.setTpSl(PAIR))

    const { takeProfit: _takeProfit, ...onlyStopLoss } = PAIR
    const result = await settle(client.rfq.setTpSl(onlyStopLoss))

    expect(readPending(orders)).toMatchObject([{ triggerPrice: '20' }])
    expect(result.cancellation?.txHash).toBe(world.last().hash)
    expect(result).not.toHaveProperty('takeProfit')
    expect(world.readContractCalls()).toEqual([CANCEL])
    expect(world.primary.signTypedData).toHaveBeenCalledTimes(2 + 1 + 1)
  })

  it('keeps the former pair when a prompt is rejected', async () => {
    const world = await createReadyWorld()
    const { client, orders, primary } = world

    await settle(client.rfq.setTpSl(PAIR))

    const sent = world.accepted.length

    primary.signTypedData
      .mockImplementationOnce(
        fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }).signTypedData,
      )
      .mockRejectedValueOnce({ code: 4001, message: 'User rejected' })

    const error = await catchError(() => settle(client.rfq.setTpSl(PAIR)))

    expect(error).toBeInstanceOf(UserRejectedError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect(readPending(orders)).toHaveLength(2)
    expect(world.accepted).toHaveLength(sent)
  })

  it('signs again when the lane moved on meanwhile', async () => {
    const world = await createReadyWorld()
    const { lane, client, orders, primary } = world

    await settle(client.rfq.setTpSl(PAIR))
    primary.signTypedData.mockClear()

    const result = await settle(
      client.rfq.setTpSl(PAIR, {
        onStatus: ({ stage }) => {
          if (stage === 'broadcast') {
            lane.laneVersion += 3
          }
        },
      }),
    )

    expect(result.stopLoss).toBeDefined()
    expect(readPending(orders)).toHaveLength(2)
    expect(primary.signTypedData).toHaveBeenCalledTimes(2 + 1 + 2)
  })

  it('waits until the server knows of the cancellation', async () => {
    let refusals = 3
    const { client } = await createReadyWorld({
      handlers: {
        CreateConditionalOrder: (request) =>
          refusals-- > 0 ? fail(6, 'exists')(request) : { order: undefined },
      },
    })

    expect(await settle(client.rfq.setTpSl(PAIR))).toHaveProperty('stopLoss')
  })

  it('finds an order whose answer was lost instead of placing it twice', async () => {
    const placed: any[] = []
    const { client } = await createReadyWorld({
      handlers: {
        CreateConditionalOrder: (request) => {
          placed.push(
            createTpSlOrder({
              rfqId: request.order.rfqId,
              triggerType: request.order.triggerType,
            }),
          )

          return fail(14, 'lost')(request)
        },
        ListConditionalOrders: () => ({ next: [], orders: placed }),
      },
    })

    placed.length = 0
    await settle(client.rfq.setTpSl(PAIR))

    expect(placed).toHaveLength(2)
  })

  it('tells what is missing when one side can not be placed', async () => {
    const { client } = await createReadyWorld({
      handlers: {
        CreateConditionalOrder: (request) =>
          request.order.triggerPrice === '20'
            ? fail(3, 'too far')(request)
            : { order: undefined },
      },
    })
    const error = await catchError(() => settle(client.rfq.setTpSl(PAIR)))

    expect(error).toBeInstanceOf(TpSlIncompleteError)
    expect(SetTpSlError.isError(error)).toBe(true)
    expect(error).toMatchObject({
      uncertain: [],
      missing: ['stopLoss'],
      placed: { takeProfit: { rfqId: expect.any(BigInt) } },
      cause: expect.any(RfqRefusedError),
    })
    expect(isDefinitelyNotExecuted(error)).toBe(false)
  })

  it('tells when the cancellation may have gone through', async () => {
    let isStuck = false
    const world = await createReadyWorld({
      handlers: {
        GetTx: ({ hash }) =>
          isStuck
            ? fail(5, 'tx not found')({})
            : { txResponse: { txhash: hash, height: 1_000n } },
      },
    })

    await settle(world.client.rfq.setTpSl(PAIR))
    isStuck = true

    const error = await catchError(() =>
      settle(world.client.rfq.setTpSl(PAIR, { timeout: 1_000 })),
    )

    expect(error).toBeInstanceOf(TpSlIncompleteError)
    expect(error).toMatchObject({
      placed: {},
      uncertain: [],
      missing: ['takeProfit', 'stopLoss'],
      cause: expect.any(AmbiguousBroadcastError),
    })
    expect((error as Error).cause).toMatchObject({ txHash: world.last().hash })
    expect(world.orders).toHaveLength(2)
  })

  it('finds what the server took although it was aborted', async () => {
    const controller = new AbortController()
    const placed: any[] = []
    const { client } = await createReadyWorld({
      handlers: {
        CreateConditionalOrder: (request) => {
          if (request.order.triggerType === 'mark_price_lte') {
            controller.abort()
            setTimeout(
              () =>
                placed.push(
                  createTpSlOrder({
                    rfqId: request.order.rfqId,
                    triggerType: 'mark_price_lte',
                  }),
                ),
              800,
            )
          }

          return fail(14, 'lost')(request)
        },
        ListConditionalOrders: () => ({ next: [], orders: placed }),
      },
    })
    const error = await catchError(() =>
      settle(client.rfq.setTpSl(PAIR, { signal: controller.signal })),
    )

    expect(error).toBeInstanceOf(TpSlIncompleteError)
    expect(error).toMatchObject({
      uncertain: [],
      missing: ['takeProfit'],
      placed: { stopLoss: { rfqId: placed[0].rfqId } },
      cause: { code: 'CANCELLED' },
    })
  })

  it.each([
    ['lost', fail(14, 'lost')],
    ['a duplicate', fail(6, 'exists')],
  ])(
    'does not guess when the answer is %s and it can not look',
    async (_name, answer) => {
      let hasSubmitted = false
      const { client } = await createReadyWorld({
        handlers: {
          CreateConditionalOrder: (request) => {
            hasSubmitted = true

            return request.order.triggerPrice === '20'
              ? answer(request)
              : { order: undefined }
          },
          ListConditionalOrders: (request) =>
            hasSubmitted ? fail(14)(request) : { next: [], orders: [] },
        },
      })
      const error = await catchError(() => settle(client.rfq.setTpSl(PAIR)))

      expect(error).toBeInstanceOf(TpSlIncompleteError)
      expect(error).toMatchObject({
        missing: [],
        uncertain: ['stopLoss'],
        placed: { takeProfit: {} },
      })
    },
  )

  it('does not call it refused when an earlier attempt may have arrived', async () => {
    let attempts = 0
    let hasSubmitted = false
    const { stopLoss: _stopLoss, ...onlyTakeProfit } = PAIR
    const { client } = await createReadyWorld({
      handlers: {
        CreateConditionalOrder: (request) => {
          hasSubmitted = true

          return fail(attempts++ === 0 ? 14 : 8, 'no')(request)
        },
        ListConditionalOrders: (request) =>
          hasSubmitted ? fail(14)(request) : { next: [], orders: [] },
      },
    })
    const error = await catchError(() =>
      settle(client.rfq.setTpSl(onlyTakeProfit)),
    )

    expect(error).toMatchObject({ missing: [], uncertain: ['takeProfit'] })
  })

  it('can not replace the pair of another subaccount', async () => {
    const world = await createReadyWorld()

    await settle(
      world.client.tx.send(
        await world.client.rfq.prepareSetup({ features: ['otherSubaccounts'] }),
      ),
    )
    await settle(world.client.rfq.setTpSl({ ...PAIR, subaccountNonce: 1 }))

    const error = await catchError(() => settle(world.client.rfq.setTpSl(PAIR)))

    expect(error).toMatchObject({
      uncertain: [],
      missing: ['takeProfit', 'stopLoss'],
      message: expect.stringMatching(/another subaccount/),
    })
    expect(readPending(world.orders)).toHaveLength(2)
  })

  it('needs one more grant for another subaccount', async () => {
    const world = await createReadyWorld()
    const error = await catchError(() =>
      settle(world.client.rfq.setTpSl({ ...PAIR, subaccountNonce: 1 })),
    )

    expect(error).toBeInstanceOf(RfqSetupRequiredError)
    expect(error).toMatchObject({
      missing: [{ msgTypeUrl: '/injective.exchange.v2.MsgWithdraw' }],
    })
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('keeps the former pair when the new one expires while it is signed', async () => {
    const world = await createReadyWorld()
    const { signTypedData } = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

    await settle(world.client.rfq.setTpSl(PAIR))
    world.primary.signTypedData.mockImplementationOnce(async (typedData) => {
      vi.setSystemTime(Date.now() + 60_001)

      return signTypedData(typedData)
    })

    await expect(
      settle(world.client.rfq.setTpSl({ ...PAIR, expiresInMs: 60_000 })),
    ).rejects.toThrow(ValidationError)
    expect(readPending(world.orders)).toHaveLength(2)
  })

  it.each([
    ['nothing', { takeProfit: undefined, stopLoss: undefined }],
    ['a far worst price', { stopLoss: { ...PAIR.stopLoss, worstPrice: '15' } }],
    [
      'a minimum above the quantity',
      { stopLoss: { ...PAIR.stopLoss, minFillQuantity: '11' } },
    ],
    [
      'sides that are swapped',
      { stopLoss: PAIR.takeProfit, takeProfit: PAIR.stopLoss },
    ],
    ['no minimum', { stopLoss: { triggerPrice: '20', worstPrice: '18' } }],
    ['more than a hundred years', { expiresInMs: 100 * 365 * DAY + 1 }],
  ])('rejects %s before any request', async (_name, fields) => {
    const { calls, client } = createWorld()

    await expect(
      client.rfq.setTpSl({ ...PAIR, ...(fields as object) }),
    ).rejects.toThrow(ValidationError)
    expect(calls).toEqual([])
  })
})

describe('who signs a take-profit', () => {
  it('is the session once it was authorized to', async () => {
    const world = createWorld()
    const { client, sessionAddress } = await settle(world.connectSession())

    await settle(client.rfq.setTpSl(PAIR))
    await settle(client.rfq.setTpSl(PAIR))

    expect(world.orders.map(({ signedBy }) => signedBy)).toEqual(
      Array(4).fill(sessionAddress),
    )
    expect(world.last().signedBy).toBe(sessionAddress)
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('is the wallet when the session may not, unless that is an error', async () => {
    const world = createWorld()
    const features = ['trade'] as const
    const { client } = await settle(world.connectSession({ features }))

    await settle(client.rfq.setTpSl(PAIR))

    expect(world.orders).toMatchObject(Array(2).fill({ signedBy: PRIMARY }))

    const strict = createWorld()
    const { client: strictClient } = await settle(
      strict.connectSession({ features, onIneligible: 'throw' }),
    )
    const errors = await Promise.all([
      catchError(() => settle(strictClient.rfq.setTpSl(PAIR))),
      catchError(() =>
        settle(client.rfq.setTpSl(PAIR, { signWith: 'session' })),
      ),
    ])

    for (const error of errors) {
      expect(error).toBeInstanceOf(RfqSetupRequiredError)
      expect(error).toMatchObject({
        missing: [{ type: 'delegation', feature: 'tpSl', reason: 'missing' }],
      })
    }

    expect(strict.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('is an error when the session is not ready and it has to be', async () => {
    const world = await createReadyWorld()
    const client = world.client.extend(
      autosign({ grants: rfqSessionGrants, onIneligible: 'throw' }),
    )

    await expect(settle(client.rfq.setTpSl(PAIR))).rejects.toThrow(
      AutosignError,
    )
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })
})

describe('cancelling', () => {
  it('sends the messages of the contract', async () => {
    const world = createWorld()
    const { client } = world

    await settle(client.rfq.cancelTpSl({ marketId: MARKET }))
    await settle(client.rfq.cancelAllTpSl({ memo: 'bye' }))

    expect(isSignedByWallet(world.last(), world.primary)).toBe(true)
    expect(world.readContractCalls()).toEqual([
      CANCEL,
      { contract: RFQ_CONTRACT, msg: { cancel_all_intents: {} } },
    ])
  })
})

describe('listTpSl', () => {
  it('pages through the orders of an account', async () => {
    const requests: any[] = []
    const { reader } = createWorld({
      handlers: {
        ListConditionalOrders: (request) => {
          requests.push(request)

          return request.token
            ? {
                next: [],
                orders: [
                  createTpSlOrder({
                    txHash: 'AB',
                    status: 'failed',
                    errors: ['first', 'last'],
                    triggerType: 'mark_price_lte',
                  }),
                ],
              }
            : { next: ['b', 'c'], orders: [createTpSlOrder()] }
        },
      },
    })
    const pages = []

    for await (const { items } of reader.rfq.listTpSl({
      limit: 1,
      trader: PRIMARY,
      marketId: MARKET,
      status: ['pending', 'failed'],
    })) {
      pages.push(items)
    }

    expect(requests).toMatchObject([
      { token: '', perPage: 1, requestAddress: PRIMARY, marketId: MARKET },
      { token: 'b' },
    ])
    expect(requests[0].status).toEqual([
      'pending_trigger',
      'triggered',
      'settling',
      'submitted',
      'pending_retry',
      'failed',
    ])
    expect(pages).toEqual([
      [
        {
          rfqId: 1764590000000n,
          trader: PRIMARY,
          marketId: MARKET,
          side: 'takeProfit',
          positionDirection: 'long',
          quantity: '10',
          triggerPrice: '30',
          worstPrice: '29',
          minFillQuantity: '1',
          status: 'pending',
          createdAt: new Date(1764590000000),
          updatedAt: new Date(1764590001000),
          expiresAt: new Date(1772366000000),
        },
      ],
      [
        expect.objectContaining({
          side: 'stopLoss',
          status: 'failed',
          error: 'last',
          txHash: 'AB',
        }),
      ],
    ])
  })

  it('needs a trader without a signer', async () => {
    const { calls, reader } = createWorld()

    await expect(reader.rfq.listTpSl().firstPage()).rejects.toThrow(
      ValidationError,
    )
    expect(calls).toEqual([])
  })
})

describe('subscribeTpSl', () => {
  const update = (fields?: object) => ({
    messageType: 'conditional_order_update',
    conditionalOrder: createTpSlOrder(fields),
  })

  it('follows one market, and connects again', async () => {
    const onReconnect = vi.fn()
    const { reader, connections } = createWorld({
      server: {
        onConnect: ({ url, send }) => {
          expect(url.searchParams.get('request_address')).toBe(PRIMARY)
          expect(
            url.searchParams.get('subscribe_to_conditional_order_updates'),
          ).toBe('true')
          send([
            update({ marketId: OTHER_MARKET }),
            update({
              status: connections.length > 1 ? 'completed' : 'triggered',
            }),
          ])
        },
      },
    })
    const updates = reader.rfq
      .subscribeTpSl({ trader: PRIMARY, marketId: MARKET }, { onReconnect })
      [Symbol.asyncIterator]()

    expect((await settle(updates.next())).value).toMatchObject({
      status: 'pending',
    })

    connections[0]!.drop()

    expect((await settle(updates.next())).value).toMatchObject({
      status: 'completed',
    })
    expect(onReconnect).toHaveBeenCalledOnce()

    await updates.return!()

    expect(connections.at(-1)!.isClosed()).toBe(true)
  })

  it('gives up when it has to prove who it is, and can not', async () => {
    const { client, connections } = createWorld({
      server: {
        onConnect: ({ send, sendTrailer }) => {
          send([
            {
              messageType: 'error',
              error: { code: 'authentication_required', message: 'sign in' },
            },
          ])
          sendTrailer('grpc-status: 16\r\n')
        },
      },
    })
    const updates = client.rfq.subscribeTpSl()[Symbol.asyncIterator]()
    const error = await catchError(() => settle(updates.next()))

    expect(error).toBeInstanceOf(StreamError)
    expect(error).toMatchObject({ code: 'authentication_required' })
    expect(connections).toHaveLength(1)
  })

  it('does not take a notice for the reason of a disconnect', async () => {
    const { client } = createWorld({
      server: {
        onConnect: ({ send, sendTrailer }) => {
          send([
            {
              messageType: 'error',
              error: { code: 'authentication_required_soon', message: 'soon' },
            },
          ])
          sendTrailer('grpc-status: 14\r\ngrpc-message: gone\r\n')
        },
      },
    })
    const updates = client.rfq
      .subscribeTpSl({}, { maxReconnectAttempts: 0 })
      [Symbol.asyncIterator]()

    expect(await catchError(() => settle(updates.next()))).toMatchObject({
      code: 14,
      message: 'gone',
    })
  })

  it('stops after the last attempt', async () => {
    const { reader, connections } = createWorld({
      server: { onConnect: ({ drop }) => drop() },
    })
    const updates = reader.rfq
      .subscribeTpSl({ trader: MAKER }, { maxReconnectAttempts: 2 })
      [Symbol.asyncIterator]()

    await expect(settle(updates.next())).rejects.toThrow(StreamError)
    expect(connections).toHaveLength(3)
  })
})
