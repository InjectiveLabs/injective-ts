import { createServer } from 'node:http'
import { it, vi, expect, describe, afterEach, beforeEach } from 'vitest'
import {
  RpcError,
  mergeRpcOptions,
  ServerStreamingCall,
  RpcOutputStreamController,
} from '@protobuf-ts/runtime-rpc'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import {
  StreamTradesRequest,
  StreamTradesResponse,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { createGrpcTransport } from './grpc.js'
import {
  createAsyncSubscription,
  createGrpcStreamSubscription,
} from './stream.js'
import {
  StreamError,
  ValidationError,
  UnexpectedResponseError,
} from '../errors/index.js'
import type { AddressInfo } from 'node:net'
import type { Server, RequestListener } from 'node:http'
import type {
  MethodInfo,
  RpcOptions,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'
import type { StreamEnvironment } from './stream.js'
import type { Subscription, SubscribeOptions } from '../types/subscription.js'

type Connection = {
  readonly options: RpcOptions
  readonly responses: RpcOutputStreamController<StreamTradesResponse>
}

type Script = (connection: Connection) => void

const INPUT = StreamTradesRequest.create({ marketId: '0x1' })

const streamTrades = (transport: RpcTransport) => (options: RpcOptions) =>
  new InjectiveSpotExchangeRPCClient(transport).streamTrades(INPUT, options)

const trade = (operationType: string) =>
  StreamTradesResponse.create({ operationType })

const unsupported = () => {
  throw new Error('Not a server-streaming call')
}

const send =
  (...items: string[]): Script =>
  ({ responses }) =>
    items.forEach((item) => responses.notifyMessage(trade(item)))

const fail =
  (code: string): Script =>
  ({ responses }) =>
    responses.notifyError(new RpcError(`${code} failure`, code))

const complete: Script = ({ responses }) => responses.notifyComplete()

const all =
  (...scripts: Script[]): Script =>
  (connection) =>
    scripts.forEach((script) => script(connection))

const stayOpen: Script = () => undefined

const neverAnswer: Script = () => undefined

const createFakeTransport = (...scripts: Script[]) => {
  const connections: Connection[] = []
  const transport: RpcTransport = {
    unary: unsupported,
    duplex: unsupported,
    clientStreaming: unsupported,
    mergeOptions: (options) => mergeRpcOptions({}, options),
    serverStreaming: <I extends object, O extends object>(
      method: MethodInfo<I, O>,
      input: I,
      options: RpcOptions,
    ) => {
      const responses = new RpcOutputStreamController<StreamTradesResponse>()
      const connection = { options, responses }
      const script = scripts[connections.length] ?? stayOpen

      connections.push(connection)
      script(connection)

      return new ServerStreamingCall(
        method,
        {},
        input,
        script === neverAnswer
          ? new Promise(() => undefined)
          : Promise.resolve({}),
        responses as unknown as RpcOutputStreamController<O>,
        Promise.resolve({ code: 'OK', detail: '' }),
        Promise.resolve({}),
      )
    },
  }

  return { transport, connections }
}

const createEnvironment = () => {
  const sleep = vi.fn(async (_ms: number, _signal?: AbortSignal) => undefined)
  const environment: StreamEnvironment = {
    sleep,
    random: () => 1,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (timer) => clearTimeout(timer),
  }

  return {
    environment,
    delays: () => sleep.mock.calls.map(([ms]) => ms),
  }
}

const subscribe = (
  scripts: Script[],
  options?: SubscribeOptions,
  map: (frame: StreamTradesResponse) => string | undefined = (frame) =>
    frame.operationType,
) => {
  const { transport, connections } = createFakeTransport(...scripts)
  const { environment, delays } = createEnvironment()
  const subscription = createGrpcStreamSubscription({
    map,
    options,
    environment,
    openStream: streamTrades(transport),
  })

  return { delays, connections, subscription }
}

const take = async <T>(
  subscription: Subscription<T>,
  count: number,
): Promise<T[]> => {
  const items: T[] = []

  for await (const item of subscription) {
    items.push(item)

    if (items.length === count) {
      break
    }
  }

  return items
}

const readAll = <T>(subscription: Subscription<T>) =>
  take(subscription, Infinity)

const next = <T>(subscription: Subscription<T>) =>
  subscription[Symbol.asyncIterator]().next()

const isDisconnected = ({ options }: Connection) => options.abort?.aborted

const DONE = { done: true, value: undefined }

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createGrpcStreamSubscription', () => {
  it('yields the mapped frames and skips undefined ones', async () => {
    const { subscription } = subscribe(
      [send('a', 'skip', 'b')],
      {},
      ({ operationType }) =>
        operationType === 'skip' ? undefined : operationType.toUpperCase(),
    )

    expect(await take(subscription, 2)).toEqual(['A', 'B'])
  })

  it('connects when the first item is requested', async () => {
    const { connections, subscription } = subscribe([send('a')])

    expect(connections).toHaveLength(0)
    await take(subscription, 1)
    expect(connections).toHaveLength(1)
  })

  it('disconnects when the loop is left', async () => {
    const { connections, subscription } = subscribe([send('a', 'b')])

    for await (const _item of subscription) {
      expect(isDisconnected(connections[0]!)).toBe(false)
      break
    }

    expect(connections.map(isDisconnected)).toEqual([true])
    expect(await next(subscription)).toEqual(DONE)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends a pending read on close, which can be repeated', async () => {
    const { connections, subscription } = subscribe([stayOpen])
    const read = next(subscription)

    await subscription.close()
    await subscription.close()

    expect(await read).toEqual(DONE)
    expect(connections.map(isDisconnected)).toEqual([true])
    await vi.runAllTimersAsync()
    expect(connections).toHaveLength(1)
  })

  it('never connects when closed before the first read', async () => {
    const { connections, subscription } = subscribe([send('a')])

    await subscription.close()

    expect(await readAll(subscription)).toEqual([])
    expect(connections).toHaveLength(0)
  })

  it('ends without an error when the signal is aborted', async () => {
    const controller = new AbortController()
    const { connections, subscription } = subscribe([send('a')], {
      signal: controller.signal,
    })
    const items: string[] = []

    for await (const item of subscription) {
      items.push(item)
      controller.abort()
    }

    expect(items).toEqual(['a'])
    expect(connections.map(isDisconnected)).toEqual([true])
  })

  it('never connects when the signal is already aborted', async () => {
    const { connections, subscription } = subscribe([send('a')], {
      signal: AbortSignal.abort(),
    })

    expect(await readAll(subscription)).toEqual([])
    expect(connections).toHaveLength(0)
  })

  it('sends the headers and no deadline with every connection', async () => {
    const headers = { 'x-api-key': 'secret' }
    const { connections, subscription } = subscribe(
      [all(send('a'), complete), fail('UNAVAILABLE'), send('b')],
      { headers },
    )

    await take(subscription, 2)

    expect(connections.map(({ options }) => options.meta)).toEqual([
      headers,
      headers,
      headers,
    ])
    connections.forEach(({ options }) => {
      expect(options).not.toHaveProperty('timeout')
    })
  })

  it.each([
    ['a clean end', complete],
    ['ABORTED', fail('ABORTED')],
    ['INTERNAL', fail('INTERNAL')],
    ['DATA_LOSS', fail('DATA_LOSS')],
    ['UNAVAILABLE', fail('UNAVAILABLE')],
    ['CANCELLED by the server', fail('CANCELLED')],
    ['DEADLINE_EXCEEDED', fail('DEADLINE_EXCEEDED')],
    ['RESOURCE_EXHAUSTED', fail('RESOURCE_EXHAUSTED')],
  ])('reconnects after %s', async (_name, end) => {
    const onReconnect = vi.fn()
    const { connections, subscription } = subscribe(
      [all(send('a'), end), send('b')],
      { onReconnect },
    )

    expect(await take(subscription, 2)).toEqual(['a', 'b'])
    expect(connections.map(isDisconnected)).toEqual([true, true])
    expect(onReconnect.mock.calls).toEqual([[1]])
  })

  it('reconnects an idle connection without using up attempts', async () => {
    const { delays, connections, subscription } = subscribe(
      [stayOpen, stayOpen, stayOpen, send('a')],
      { idleTimeoutMs: 1_000, maxReconnectAttempts: 1 },
    )
    const read = next(subscription)

    await vi.advanceTimersByTimeAsync(999)
    expect(connections).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2_001)

    expect(await read).toEqual({ done: false, value: 'a' })
    expect(delays()).toEqual([250, 250, 250])
    await subscription.close()
  })

  it('gives up on a server that never answers', async () => {
    const { delays, connections, subscription } = subscribe(
      [neverAnswer, neverAnswer, neverAnswer],
      { idleTimeoutMs: 60_000, maxReconnectAttempts: 2 },
    )
    const error = readAll(subscription).catch((e) => e)

    await vi.advanceTimersByTimeAsync(180_000)

    expect(await error).toBeInstanceOf(StreamError)
    expect(delays()).toEqual([250, 500])
    expect(connections).toHaveLength(3)
  })

  it('restarts the idle timeout with every frame', async () => {
    const { connections, subscription } = subscribe([stayOpen], {
      idleTimeoutMs: 1_000,
    })
    const read = next(subscription)

    await vi.advanceTimersByTimeAsync(900)
    send('a')(connections[0]!)
    await read
    await vi.advanceTimersByTimeAsync(900)
    expect(connections).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(connections).toHaveLength(2)
    await subscription.close()
  })

  it('stays connected to a quiet stream by default', async () => {
    const { connections, subscription } = subscribe([stayOpen])
    const read = next(subscription)

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1_000)

    expect(connections).toHaveLength(1)
    await subscription.close()
    await read
  })

  it('backs off exponentially up to a limit', async () => {
    const { delays, subscription } = subscribe(
      Array.from({ length: 10 }, () => fail('UNAVAILABLE')),
      { maxReconnectAttempts: 9 },
    )

    await expect(readAll(subscription)).rejects.toThrow(StreamError)
    expect(delays()).toEqual([
      250, 500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
    ])
  })

  it('starts the backoff over once a frame is received', async () => {
    const { delays, subscription } = subscribe([
      fail('UNAVAILABLE'),
      fail('UNAVAILABLE'),
      all(send('a'), fail('UNAVAILABLE')),
      fail('UNAVAILABLE'),
      send('b'),
    ])

    expect(await take(subscription, 2)).toEqual(['a', 'b'])
    expect(delays()).toEqual([250, 500, 250, 500])
  })

  it('keeps backing off when the server ends the stream early', async () => {
    const { delays, subscription } = subscribe([
      all(send('a'), complete),
      all(send('b'), complete),
      all(send('c'), complete),
      send('d'),
    ])

    expect(await take(subscription, 4)).toEqual(['a', 'b', 'c', 'd'])
    expect(delays()).toEqual([250, 500, 1_000])
  })

  it('starts the backoff over when a long connection ends', async () => {
    const { delays, connections, subscription } = subscribe([
      all(send('a'), complete),
      all(send('b'), complete),
      send('c'),
      send('d'),
    ])

    for (const value of ['a', 'b', 'c']) {
      expect(await next(subscription)).toEqual({ value, done: false })
    }

    const read = next(subscription)

    await vi.advanceTimersByTimeAsync(30_000)
    complete(connections[2]!)

    expect(await read).toEqual({ value: 'd', done: false })
    expect(delays()).toEqual([250, 500, 250])
    await subscription.close()
  })

  it.each([
    ['ends', complete],
    ['is cut', fail('UNAVAILABLE')],
  ])('forgives a long but quiet connection that %s', async (_name, end) => {
    const { delays, connections, subscription } = subscribe([], {
      maxReconnectAttempts: 1,
    })
    const read = next(subscription)

    for (const index of [0, 1, 2]) {
      await vi.advanceTimersByTimeAsync(30_000)
      end(connections[index]!)
      await vi.advanceTimersByTimeAsync(0)
    }

    expect(delays()).toEqual([250, 250, 250])
    await subscription.close()
    expect(await read).toEqual(DONE)
  })

  it.each([
    'NOT_FOUND',
    'UNIMPLEMENTED',
    'UNAUTHENTICATED',
    'INVALID_ARGUMENT',
    'PERMISSION_DENIED',
  ])('fails immediately with %s', async (code) => {
    const { connections, subscription } = subscribe([
      all(send('a'), fail(code)),
    ])
    const items: string[] = []
    const error = await (async () => {
      for await (const item of subscription) {
        items.push(item)
      }
    })().catch((e) => e)

    expect(items).toEqual(['a'])
    expect(error).toBeInstanceOf(StreamError)
    expect(error).toMatchObject({ code, message: `${code} failure` })
    expect(error.cause).toBeInstanceOf(RpcError)
    expect(connections.map(isDisconnected)).toEqual([true])
    expect(await next(subscription)).toEqual(DONE)
  })

  it('fails after the maximum of reconnect attempts', async () => {
    const onReconnect = vi.fn()
    const { connections, subscription } = subscribe(
      [fail('UNAVAILABLE'), complete, fail('DATA_LOSS')],
      { onReconnect, maxReconnectAttempts: 2 },
    )

    await expect(readAll(subscription)).rejects.toMatchObject({
      name: 'StreamError',
      code: 'DATA_LOSS',
      cause: expect.any(RpcError),
    })
    expect(connections).toHaveLength(3)
    expect(onReconnect.mock.calls).toEqual([[1], [2]])
  })

  it('fails when the server keeps closing the stream', async () => {
    const { subscription } = subscribe([complete, complete], {
      maxReconnectAttempts: 1,
    })

    await expect(readAll(subscription)).rejects.toThrow(
      new StreamError('The server closed the stream'),
    )
  })

  it('disconnects and fails when a frame cannot be mapped', async () => {
    const cause = new TypeError('corrupt')
    const { connections, subscription } = subscribe([send('a')], {}, () => {
      throw cause
    })
    const error = await readAll(subscription).catch((e) => e)

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(error.cause).toBe(cause)
    expect(connections.map(isDisconnected)).toEqual([true])
  })

  it('keeps the errors of the client that map throws', async () => {
    const error = new ValidationError('invalid')
    const { subscription } = subscribe([send('a')], {}, () => {
      throw error
    })

    await expect(readAll(subscription)).rejects.toBe(error)
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('callback')
      },
    ],
    ['rejects', () => Promise.reject(new Error('callback'))],
  ])('goes on when onReconnect %s', async (_name, onReconnect) => {
    const { subscription } = subscribe([complete, send('a')], { onReconnect })

    expect(await take(subscription, 1)).toEqual(['a'])
  })

  it('does not reconnect when closed by onReconnect', async () => {
    const { connections, subscription } = subscribe([complete], {
      onReconnect: () => void subscription.close(),
    })

    expect(await readAll(subscription)).toEqual([])
    expect(connections).toHaveLength(1)
  })

  it('waits before a reconnect and stops waiting on close', async () => {
    const { transport, connections } = createFakeTransport(
      complete,
      fail('UNAVAILABLE'),
    )
    const subscription = createGrpcStreamSubscription({
      openStream: streamTrades(transport),
      map: (frame) => frame.operationType,
    })
    const read = next(subscription)

    await vi.advanceTimersByTimeAsync(124)
    expect(connections).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(126)
    expect(connections).toHaveLength(2)

    await subscription.close()

    expect(await read).toEqual(DONE)
    await vi.runAllTimersAsync()
    expect(connections).toHaveLength(2)
  })

  it('drops the oldest items when the consumer is too slow', async () => {
    const { connections, subscription } = subscribe([send('a')], {
      maxBufferSize: 2,
    })

    await next(subscription)
    send('b', 'c', 'd', 'e')(connections[0]!)
    await vi.advanceTimersByTimeAsync(0)

    expect(await take(subscription, 2)).toEqual(['d', 'e'])
  })
})

describe('createGrpcStreamSubscription over HTTP', () => {
  const servers: Server[] = []

  const startServer = async (listener: RequestListener): Promise<string> => {
    const server = createServer(listener)

    servers.push(server)
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve)
    })

    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  const tradeFrame = (item: string): Buffer => {
    const data = StreamTradesResponse.toBinary(trade(item))
    const header = Buffer.alloc(5)

    header.writeUInt32BE(data.length, 1)

    return Buffer.concat([header, data])
  }

  const subscribeTo = (url: string, options?: SubscribeOptions) =>
    createGrpcStreamSubscription({
      options,
      openStream: streamTrades(createGrpcTransport(url, { timeout: 50 })),
      environment: createEnvironment().environment,
      map: (frame) => frame.operationType,
    })

  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(() => {
    servers.splice(0).forEach((server) => {
      server.closeAllConnections()
      server.close()
    })
  })

  it('survives a cut connection and closes the socket at the end', async () => {
    const received: unknown[] = []
    let onSocketClose = () => {}
    const socketClosed = new Promise<void>((resolve) => {
      onSocketClose = resolve
    })
    const url = await startServer((request, response) => {
      received.push(request.headers['x-api-key'])
      response.writeHead(200, { 'content-type': 'application/grpc-web+proto' })

      if (received.length === 1) {
        response.write(tradeFrame('a'), () => response.destroy())
      } else {
        response.on('close', onSocketClose)
        response.write(tradeFrame('b'))
      }
    })
    const subscription = subscribeTo(url, { headers: { 'x-api-key': 'key' } })

    expect(await take(subscription, 2)).toEqual(['a', 'b'])
    expect(received).toEqual(['key', 'key'])
    await socketClosed
  })

  it('reconnects after a 5xx answer, but not after a 4xx one', async () => {
    const statuses = [500, 520, 403]
    const url = await startServer((_request, response) => {
      response.writeHead(statuses.shift() ?? 200)
      response.end()
    })

    await expect(readAll(subscribeTo(url))).rejects.toMatchObject({
      status: 403,
      name: 'StreamError',
      code: 'PERMISSION_DENIED',
    })
    expect(statuses).toEqual([])
  })
})

describe('createAsyncSubscription', () => {
  it('yields what was emitted and ends when run resolves', async () => {
    const subscription = createAsyncSubscription<number>(async (emit) => {
      emit(1)
      await Promise.resolve()
      emit(2)
    })

    expect(await readAll(subscription)).toEqual([1, 2])
  })

  it('throws what run rejects with, once and after the items', async () => {
    const error = new StreamError('resync failed')
    const subscription = createAsyncSubscription<number>(async (emit) => {
      emit(1)
      emit(2)
      throw error
    })

    expect(await next(subscription)).toEqual({ done: false, value: 1 })
    expect(await next(subscription)).toEqual({ done: false, value: 2 })
    await expect(next(subscription)).rejects.toBe(error)
    expect(await next(subscription)).toEqual(DONE)
  })

  it('aborts the signal of run on close and ignores what follows', async () => {
    let runSignal: AbortSignal | undefined
    const subscription = createAsyncSubscription<number>(
      async (emit, signal) => {
        runSignal = signal
        emit(1)
        await new Promise((resolve) => {
          signal.addEventListener('abort', resolve)
        })
        emit(2)
        throw new Error('too late')
      },
    )

    expect(await take(subscription, 1)).toEqual([1])
    expect(runSignal?.aborted).toBe(true)
    expect(await readAll(subscription)).toEqual([])
  })

  it('stops listening to the signal of the caller when it ends', async () => {
    const { signal } = new AbortController()
    const add = vi.spyOn(signal, 'addEventListener')
    const remove = vi.spyOn(signal, 'removeEventListener')

    await readAll(createAsyncSubscription(async () => undefined, { signal }))

    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0]?.[1])
  })

  it('answers concurrent reads in order', async () => {
    const subscription = createAsyncSubscription<number>(async (emit) => {
      await Promise.resolve()
      emit(1)
      emit(2)
    })

    expect(
      await Promise.all([
        next(subscription),
        next(subscription),
        next(subscription),
      ]),
    ).toEqual([{ done: false, value: 1 }, { done: false, value: 2 }, DONE])
  })

  it('keeps the newest items up to the buffer size', async () => {
    const subscription = createAsyncSubscription<number>(
      async (emit) => {
        for (let item = 1; item <= 10; item++) {
          emit(item)
        }
      },
      { maxBufferSize: 3 },
    )

    expect(await readAll(subscription)).toEqual([8, 9, 10])
  })
})
