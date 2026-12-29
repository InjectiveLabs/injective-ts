import { recoverTypedDataAddress } from 'viem'
import { vi, it, expect, describe, afterEach } from 'vitest'
import { ethToInjective, injectiveToEth } from '@injectivelabs/client/encoding'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  StreamError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
} from '@injectivelabs/client'
import {
  RfqRefusedError,
  RequestQuotesError,
  isDefinitelyNotExecuted,
} from '@injectivelabs/client/rfq'
import { PRIMARY } from '../client/fakeNode.js'
import { catchError } from '../actions/testing.js'
import {
  fail,
  LONG,
  MAKER,
  settle,
  MARKET,
  createWorld,
  createQuote,
  OTHER_MARKET,
  RFQ_CONTRACT,
} from './testing.js'
import type { RfqQuote } from '@injectivelabs/client/rfq'
import type { StreamServer, FakeConnection } from './testing.js'

const NONCE = `0x${'0c'.repeat(32)}`
const EXPIRES_AT = 1764590010000n

afterEach(() => {
  vi.useRealTimers()
})

const ack = (clientId: string, rfqId = 11n) => ({
  messageType: 'request_ack',
  requestAck: { rfqId, clientId, status: 'ok' },
})

const ackPrices = (clientId: string) => ({
  messageType: 'request_ack',
  requestAck: { clientId, status: 'ok' },
})

const quote = (fields?: object) => ({
  messageType: 'quote',
  quote: createQuote(fields),
})

const answering = (
  answer: (clientId: string, connection: FakeConnection) => object[],
): StreamServer => ({
  onMessage: ({ request }, connection) => {
    if (request) {
      connection.send(answer(request.clientId, connection))
    }
  },
})

const take = async <T>(items: AsyncIterable<T>, count: number) => {
  const taken: T[] = []

  for await (const item of items) {
    taken.push(item)

    if (taken.length === count) {
      break
    }
  }

  return taken
}

describe('openQuoteStream', () => {
  it('asks for quotes and trades against the picked ones', async () => {
    const world = createWorld({
      server: answering((clientId) => [
        ack(clientId),
        quote({ price: '25.4' }),
        quote({
          price: '25',
          evmChainId: 0n,
          signMode: '',
          minFillQuantity: '',
        }),
      ]),
    })
    const { client, connections } = world
    const stream = await client.rfq.openQuoteStream()
    const { rfqId, quotes } = await stream.requestQuotes(LONG)
    const [first, second] = await take(quotes, 2)

    expect(rfqId).toBe(11n)
    expect(first).toEqual({
      rfqId: 11n,
      maker: MAKER,
      taker: PRIMARY,
      price: '25.4',
      margin: '60',
      quantity: '10',
      marketId: MARKET,
      direction: 'long',
      isIndicative: false,
      minFillQuantity: '1',
      signMode: 'v2',
      evmChainId: 1439,
      signature: `0x${'ab'.repeat(65)}`,
      expiry: { type: 'time', time: new Date(1798546858652) },
    })
    expect(connections[0]!.sent[0]!.request).toMatchObject({
      margin: '50',
      quantity: '10',
      marketId: MARKET,
      priceCheck: false,
      direction: 'long',
      worstPrice: '25.5',
    })
    expect(connections[0]!.url.origin).toBe(
      'wss://testnet.rfq.ws.injective.network',
    )

    const msg = await client.rfq.prepareAcceptQuotes({
      rfqId,
      order: {
        ...LONG,
        cid: 'mine',
        subaccountNonce: 2,
        unfilledAction: { type: 'limit', price: '25.00' },
      },
      quotes: [second!, first!],
    })
    const { txHash } = await client.tx.send(msg)
    const { sender } = MsgExecuteContractCompat.fromBinary(
      world.last().msgs[0]!.value,
    )
    const signature = Buffer.from('ab'.repeat(65), 'hex').toString('base64')

    expect(sender).toBe(PRIMARY)
    expect(txHash).toBe(world.last().hash)
    expect(world.readContractCalls()).toEqual([
      {
        contract: RFQ_CONTRACT,
        msg: {
          accept_quote: {
            rfq_id: 11,
            cid: 'mine',
            margin: '50',
            quantity: '10',
            direction: 'long',
            market_id: MARKET,
            worst_price: '25.5',
            subaccount_nonce: 2,
            unfilled_action: { limit: { price: '25' } },
            quotes: [
              {
                signature,
                price: '25',
                margin: '60',
                maker: MAKER,
                quantity: '10',
                expiry: { ts: 1798546858652 },
              },
              {
                signature,
                price: '25.4',
                margin: '60',
                maker: MAKER,
                quantity: '10',
                sign_mode: 'v2',
                evm_chain_id: 1439,
                min_fill_quantity: '1',
                expiry: { ts: 1798546858652 },
              },
            ],
          },
        },
      },
    ])
  })

  it('keeps quotes that arrive before the acknowledgement', async () => {
    const { client } = createWorld({
      server: answering((clientId) => [
        quote({ price: '24' }),
        quote({ price: '23', rfqId: 12n }),
        ack(clientId),
        quote({ price: '25' }),
      ]),
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const { quotes } = await requestQuotes(LONG)

    expect((await take(quotes, 2)).map(({ price }) => price)).toEqual([
      '24',
      '25',
    ])
  })

  it('leaves out what is not for the order', async () => {
    const { client } = createWorld({
      server: answering((clientId) => [
        ack(clientId),
        quote({ rfqId: 12n }),
        quote({ marketId: OTHER_MARKET }),
        quote({ takerDirection: 'short' }),
        quote({ taker: MAKER }),
        quote({ contractAddress: MAKER }),
        quote({ signature: '' }),
        quote({ expiry: undefined }),
        quote({ price: '25' }),
      ]),
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const { quotes } = await requestQuotes(LONG)

    expect(await take(quotes, 1)).toMatchObject([{ price: '25' }])
  })

  it('serves several requests, however the messages are cut', async () => {
    let rfqId = 20n
    const { client, connections } = createWorld({
      server: {
        onMessage: ({ request }, connection) => {
          rfqId++
          connection.send(
            [
              ack(request!.clientId, rfqId),
              quote({ rfqId, price: `${rfqId}` }),
            ],
            7,
          )
        },
      },
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const requested = await Promise.all([
      requestQuotes(LONG),
      requestQuotes(LONG),
    ])
    const prices = await Promise.all(
      requested.map(({ quotes }) => take(quotes, 1)),
    )

    expect(prices).toMatchObject([[{ price: '21' }], [{ price: '22' }]])
    expect(connections).toHaveLength(1)
  })

  it('shows indicative prices, which can not be accepted', async () => {
    const { client, connections } = createWorld({
      server: answering((clientId, { sent }) =>
        sent.length === 1
          ? [ackPrices(clientId), quote()]
          : [
              quote({
                clientId,
                rfqId: 0n,
                price: '24',
                signature: '',
                priceCheck: true,
                minFillQuantity: '',
              }),
            ],
      ),
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const order = { ...LONG, indicative: true } as const
    const first = await take((await requestQuotes(order)).quotes, 1)
    const known = await take((await requestQuotes(order)).quotes, 9)

    expect(connections[0]!.sent[0]!.request!.priceCheck).toBe(true)
    expect(first).toMatchObject([{ price: '25', isIndicative: true }])
    expect(known).toMatchObject([
      { price: '24', taker: PRIMARY, isIndicative: true },
    ])

    const error = await catchError(() =>
      client.rfq.prepareAcceptQuotes({
        order: LONG,
        rfqId: 11n,
        // @ts-expect-error: not an offer
        quotes: first,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
  })

  it('gives each request for prices those of its own quantity', async () => {
    const ids = new Map<string, string>()
    const { client } = createWorld({
      server: {
        onMessage: ({ request }, { send }) => {
          ids.set(request!.quantity, request!.clientId)

          if (ids.size === 3) {
            send([
              quote({ rfqId: 32n, quantity: '20', price: '22' }),
              ackPrices(ids.get('10')!),
              ackPrices(ids.get('20')!),
              ack(ids.get('30')!, 33n),
              quote({ rfqId: 31n, quantity: '10.0', price: '21' }),
              quote({ rfqId: 99n, quantity: '15', price: '99' }),
              quote({ rfqId: 31n, marketId: OTHER_MARKET, price: '99' }),
              quote({ rfqId: 33n, quantity: '10', price: '23' }),
              quote({ rfqId: 32n, quantity: '20', price: '24' }),
              quote({ rfqId: 31n, quantity: '10', price: '25' }),
            ])
          }
        },
      },
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const ask = (quantity: string) =>
      requestQuotes({ ...LONG, quantity, indicative: true })
    const [ten, twenty, firm] = await Promise.all([
      ask('10'),
      ask('20'),
      requestQuotes({ ...LONG, quantity: '30' }),
    ])

    expect(await take(ten.quotes, 2)).toMatchObject([
      { price: '21' },
      { price: '25' },
    ])
    expect(await take(twenty.quotes, 2)).toMatchObject([
      { price: '22' },
      { price: '24' },
    ])
    expect(await take(firm.quotes, 1)).toMatchObject([{ price: '23' }])
  })

  it('gives known prices to the request that they name', async () => {
    const asked: { readonly clientId: string; readonly quantity: string }[] = []
    const { client } = createWorld({
      server: {
        onMessage: ({ request }, { send }) => {
          asked.push(request!)

          if (asked.length === 2) {
            send(
              asked.toReversed().map(({ clientId, quantity }) =>
                quote({
                  clientId,
                  quantity,
                  rfqId: 0n,
                  signature: '',
                  priceCheck: true,
                  price: `2${quantity}`,
                }),
              ),
            )
          }
        },
      },
    })
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const ask = async (quantity: string) => {
      const { quotes } = await requestQuotes({
        ...LONG,
        quantity,
        indicative: true,
      })

      return take(quotes, 9)
    }

    expect(await Promise.all([ask('1'), ask('2')])).toMatchObject([
      [{ price: '21', quantity: '1' }],
      [{ price: '22', quantity: '2' }],
    ])
  })

  it('says why the server refused a request, and stays open', async () => {
    const { client } = createWorld({
      server: answering((clientId, { sent }) =>
        sent.length === 1
          ? [
              { messageType: 'error', error: { message: 'soon', code: 'x' } },
              {
                messageType: 'error',
                error: { id: clientId, code: 'invalid', message: 'bad market' },
              },
            ]
          : [ack(clientId)],
      ),
    })
    const stream = await client.rfq.openQuoteStream()
    const error = await catchError(() => stream.requestQuotes(LONG))

    expect(error).toBeInstanceOf(RfqRefusedError)
    expect(error).toMatchObject({ code: 'invalid', message: 'bad market' })
    expect(RequestQuotesError.isError(error)).toBe(true)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect((await stream.requestQuotes(LONG)).rfqId).toBe(11n)
  })

  it('ends requests with an error when the connection drops', async () => {
    const { client, connections } = createWorld({
      server: answering((clientId) => [ack(clientId), quote()]),
    })
    const stream = await client.rfq.openQuoteStream()
    const { quotes } = await stream.requestQuotes(LONG)

    connections[0]!.sendTrailer('grpc-status: 14\r\ngrpc-message: gone\r\n')

    const seen: RfqQuote[] = []
    const error = await catchError(async () => {
      for await (const item of quotes) {
        seen.push(item)
      }
    })

    expect(seen).toHaveLength(1)
    expect(error).toBeInstanceOf(StreamError)
    expect(error).toMatchObject({ code: 14, message: 'gone' })
    expect(stream.isOpen()).toBe(false)
    await expect(stream.requestQuotes(LONG)).rejects.toThrow(StreamError)
    expect(connections).toHaveLength(1)
  })

  it('ends requests without an error when it is closed', async () => {
    const { client, connections } = createWorld({
      server: answering((clientId) => [ack(clientId)]),
    })
    const controller = new AbortController()
    const stream = await client.rfq.openQuoteStream({
      signal: controller.signal,
    })
    const { quotes } = await stream.requestQuotes(LONG)
    const other = await client.rfq.openQuoteStream()

    controller.abort()
    await other.close()
    await other.close()

    expect(await take(quotes, 1)).toEqual([])
    expect(connections.map(({ isClosed }) => isClosed())).toEqual([true, true])
  })

  it('does not wait forever', async () => {
    vi.useFakeTimers()

    const { client } = createWorld()
    const stream = await client.rfq.openQuoteStream()
    const acknowledged = settle(stream.requestQuotes(LONG))

    await expect(acknowledged).rejects.toThrow(TimeoutError)

    await vi.advanceTimersByTimeAsync(30_000)

    expect(stream.isOpen()).toBe(false)
  })

  it('rejects an order without a margin or a limit before asking', async () => {
    const { client, connections } = createWorld()
    const { requestQuotes } = await client.rfq.openQuoteStream()
    const { margin: _margin, ...rest } = LONG

    for (const order of [
      rest,
      { ...LONG, margin: '0' },
      { ...LONG, reduceOnly: true },
      { ...LONG, worstPrice: undefined },
      { ...LONG, direction: 'buy' },
      { ...LONG, unfilledAction: { type: 'limit' } },
    ]) {
      await expect(requestQuotes(order as any)).rejects.toThrow(ValidationError)
    }

    expect(connections[0]!.sent).toEqual([])
  })
})

describe('proving whose stream it is', () => {
  const createGate = () => {
    const signers: string[] = []
    const server: StreamServer = {
      onConnect: ({ url, send }) => {
        if (url.searchParams.get('auth_version')) {
          send([
            {
              messageType: 'challenge',
              challenge: { nonce: NONCE, expiresAt: EXPIRES_AT },
            },
          ])
        }
      },
      onMessage: async ({ auth, request }, { send }) => {
        if (auth) {
          signers.push(
            ethToInjective(
              await recoverTypedDataAddress({
                signature: auth.signature as `0x${string}`,
                domain: {
                  name: 'RFQ',
                  version: '1',
                  verifyingContract: injectiveToEth(RFQ_CONTRACT),
                },
                types: {
                  TakerStreamAuthChallenge: [
                    { name: 'taker', type: 'address' },
                    { name: 'nonce', type: 'bytes32' },
                    { name: 'expiresAt', type: 'uint64' },
                  ],
                },
                primaryType: 'TakerStreamAuthChallenge',
                message: {
                  nonce: NONCE as `0x${string}`,
                  expiresAt: EXPIRES_AT,
                  taker: injectiveToEth(PRIMARY),
                },
              }),
            ),
          )
          send([
            { messageType: 'auth_result', authResult: { authenticated: true } },
          ])
        } else {
          send([ack(request!.clientId)])
        }
      },
    }

    return { server, signers }
  }

  it('is up to the session, without asking the wallet', async () => {
    const { server, signers } = createGate()
    const world = createWorld({ server })
    const { client, sessionAddress } = await world.connectSession({
      features: ['streamAuth'],
    })
    const stream = await client.rfq.openQuoteStream()

    expect(signers).toEqual([sessionAddress])
    expect(stream.isAuthenticated).toBe(true)
    expect((await stream.requestQuotes(LONG)).rfqId).toBe(11n)
    expect(world.connections[0]!.url.searchParams.get('request_address')).toBe(
      PRIMARY,
    )
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('is up to the wallet only when asked for', async () => {
    const { server, signers } = createGate()
    const { client, primary } = createWorld({ server })

    expect((await client.rfq.openQuoteStream()).isAuthenticated).toBe(false)
    expect(primary.signTypedData).not.toHaveBeenCalled()

    const stream = await client.rfq.openQuoteStream({ authenticate: true })

    expect(stream.isAuthenticated).toBe(true)
    expect(signers).toEqual([PRIMARY])
  })

  it('is not up to a session that the server would not accept', async () => {
    const { server, signers } = createGate()
    const world = createWorld({ server })
    const { client } = await world.connectSession()

    expect((await client.rfq.openQuoteStream()).isAuthenticated).toBe(false)
    expect(world.connections[0]!.url.searchParams.has('auth_version')).toBe(
      false,
    )
    expect(signers).toEqual([])
    expect(world.primary.signTypedData).not.toHaveBeenCalled()

    const stream = await client.rfq.openQuoteStream({ authenticate: true })

    expect(stream.isAuthenticated).toBe(true)
    expect(signers).toEqual([PRIMARY])
  })

  it('does without it when the delegation can not be looked up', async () => {
    const world = createWorld({
      server: createGate().server,
      handlers: { SmartContractState: fail(13, 'down') },
    })
    const { client } = await world.connectSession({ features: [] })

    expect((await client.rfq.openQuoteStream()).isAuthenticated).toBe(false)
    await expect(
      client.rfq.openQuoteStream({ authenticate: true }),
    ).rejects.toThrow(GrpcTransportError)
    expect(world.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('fails when it was asked for and the server says no', async () => {
    const refusal = {
      messageType: 'auth_result',
      authResult: { authenticated: false, code: 'nope', message: 'unknown' },
    }
    const world = createWorld({
      server: { onConnect: ({ send }) => send([refusal]) },
    })
    const { client } = await world.connectSession({ features: ['streamAuth'] })
    const error = await catchError(() =>
      client.rfq.openQuoteStream({ authenticate: true }),
    )

    expect(error).toBeInstanceOf(RfqRefusedError)
    expect(error).toMatchObject({ code: 'nope' })
    expect(world.connections[0]!.isClosed()).toBe(true)
    expect((await client.rfq.openQuoteStream()).isAuthenticated).toBe(false)
  })
})

describe('prepareAcceptQuotes', () => {
  const offer: RfqQuote = {
    rfqId: 11n,
    maker: MAKER,
    taker: PRIMARY,
    price: '25',
    margin: '60',
    quantity: '10',
    marketId: MARKET,
    direction: 'long',
    isIndicative: false,
    signature: `0x${'ab'.repeat(65)}`,
    expiry: { type: 'height', height: 99n },
  }

  it('needs no signer when it knows the taker', async () => {
    const { reader } = createWorld()
    const request = {
      rfqId: 11n,
      quotes: [offer],
      taker: injectiveToEth(PRIMARY),
      order: {
        marketId: MARKET,
        direction: 'long',
        quantity: '10',
        reduceOnly: true,
        worstPrice: '25.5',
      },
    } as const
    const { value } = await reader.rfq.prepareAcceptQuotes(request)
    const { msg, sender } = MsgExecuteContractCompat.fromBinary(value)

    expect(sender).toBe(PRIMARY)
    expect(JSON.parse(msg).accept_quote).toMatchObject({
      margin: '0',
      quotes: [{ expiry: { h: 99 } }],
    })
  })

  it.each([
    ['no quotes', []],
    ['another request', [offer, { ...offer, rfqId: 12n }]],
    ['another market', [{ ...offer, marketId: OTHER_MARKET }]],
    ['another direction', [{ ...offer, direction: 'short' as const }]],
    ['another taker', [{ ...offer, taker: MAKER }]],
  ])('rejects %s', async (_name, quotes) => {
    const { client } = createWorld()

    await expect(
      client.rfq.prepareAcceptQuotes({ quotes, order: LONG, rfqId: 11n }),
    ).rejects.toThrow(ValidationError)
  })
})
