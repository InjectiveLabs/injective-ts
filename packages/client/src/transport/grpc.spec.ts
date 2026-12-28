import { createServer } from 'node:http'
import { it, vi, expect, describe, afterEach } from 'vitest'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb.client'
import { QueryBalanceResponse } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb'
import { TimeoutError, GrpcTransportError } from '../errors/index.js'
import {
  loadModule,
  executeGrpcRead,
  executeGrpcWrite,
  createGrpcTransport,
} from './index.js'
import type { AddressInfo } from 'node:net'
import type { Server, RequestListener } from 'node:http'
import type { GrpcTransportOptions } from './index.js'
import type { RequestOptions } from '../types/index.js'

const servers: Server[] = []

const REQUEST = { address: 'inj1a', denom: 'inj' }

const NO_WAIT = { random: () => 0, sleep: vi.fn(async () => undefined) }

const startServer = async (listener: RequestListener): Promise<string> => {
  const server = createServer(listener)

  servers.push(server)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const frame = (type: number, data: Uint8Array): Buffer => {
  const header = Buffer.alloc(5)

  header.writeUInt8(type, 0)
  header.writeUInt32BE(data.length, 1)

  return Buffer.concat([header, data])
}

const MESSAGE = frame(
  0,
  QueryBalanceResponse.toBinary({ balance: { denom: 'inj', amount: '5' } }),
)

const GRPC_HEADERS = { 'content-type': 'application/grpc-web+proto' }

const respondOk: RequestListener = (_request, response) => {
  response.writeHead(200, GRPC_HEADERS)
  response.end(
    Buffer.concat([MESSAGE, frame(128, Buffer.from('grpc-status: 0\r\n'))]),
  )
}

const respondStatus =
  (status: number, message = 'failed'): RequestListener =>
  (_request, response) => {
    response.writeHead(200, {
      ...GRPC_HEADERS,
      'grpc-message': message,
      'grpc-status': String(status),
    })
    response.end()
  }

const inTurn = (...listeners: RequestListener[]) => {
  const listener = vi.fn<RequestListener>((request, response) => {
    const next = listeners.length > 1 ? listeners.shift() : listeners[0]

    next?.(request, response)
  })

  return listener
}

const balanceCall = (url: string, options?: GrpcTransportOptions) => {
  const client = new QueryClient(createGrpcTransport(url, options))

  return (rpcOptions: Parameters<typeof client.balance>[1]) =>
    client.balance(REQUEST, rpcOptions).response
}

const readBalance = (
  url: string,
  options?: RequestOptions,
  transportOptions?: GrpcTransportOptions,
) => executeGrpcRead(balanceCall(url, transportOptions), options, NO_WAIT)

afterEach(() => {
  servers.splice(0).forEach((server) => {
    server.closeAllConnections()
    server.close()
  })
})

describe('createGrpcTransport', () => {
  it('returns the response', async () => {
    const url = await startServer(respondOk)

    expect(await readBalance(url)).toEqual({
      balance: { denom: 'inj', amount: '5' },
    })
  })

  it('merges headers, the ones of the call first', async () => {
    const listener = inTurn(respondOk)
    const url = await startServer(listener)

    await readBalance(
      url,
      { headers: { 'x-a': 'call', 'x-b': 'call' }, timeout: 5_000 },
      { headers: async () => ({ 'x-a': 'client', 'x-c': 'client' }) },
    )

    const headers = listener.mock.calls[0]?.[0].headers

    expect(headers).toMatchObject({
      'x-a': 'call',
      'x-b': 'call',
      'x-c': 'client',
    })
    // Not allowed by the CORS policy of the public chain endpoints.
    expect(headers).not.toHaveProperty('grpc-timeout')
  })

  it('reports a lost connection as unavailable, not as internal', async () => {
    const url = await startServer((request) => request.socket.destroy())
    const error = await readBalance(url, { retries: 0 }).catch((e) => e)

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error.code).toBe('UNAVAILABLE')
    expect(error.cause.cause).toBeInstanceOf(TypeError)
  })

  it('reports a connection lost during the response as unavailable', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(200, GRPC_HEADERS)
      response.write(MESSAGE.subarray(0, 6), () => response.destroy())
    })

    await expect(readBalance(url, { retries: 0 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    })
  })

  it('keeps INTERNAL for errors of the server', async () => {
    const url = await startServer(respondStatus(13, 'bad%20state'))

    await expect(readBalance(url)).rejects.toMatchObject({
      code: 'INTERNAL',
      message: 'bad state',
    })
  })

  it('times out when the server does not answer', async () => {
    const url = await startServer(() => undefined)

    await expect(
      readBalance(url, { timeout: 30, retries: 0 }),
    ).rejects.toBeInstanceOf(TimeoutError)
    await expect(
      readBalance(url, { retries: 0 }, { timeout: 30 }),
    ).rejects.toBeInstanceOf(TimeoutError)
  })

  it('times out when the response stalls', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(200, GRPC_HEADERS)
      response.write(MESSAGE.subarray(0, 6))
    })

    await expect(
      readBalance(url, { timeout: 100, retries: 0 }),
    ).rejects.toBeInstanceOf(TimeoutError)
  })

  it('times out even if fetch ignores the signal', async () => {
    await expect(
      readBalance(
        'http://localhost',
        { timeout: 30, retries: 0 },
        { fetch: () => new Promise(() => undefined) },
      ),
    ).rejects.toBeInstanceOf(TimeoutError)
  })
})

describe('dynamic headers', () => {
  it('counts them towards the timeout', async () => {
    const listener = inTurn(respondOk)

    await expect(
      readBalance(
        await startServer(listener),
        { timeout: 30, retries: 0 },
        { headers: () => new Promise(() => undefined) },
      ),
    ).rejects.toThrow(TimeoutError)
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('executeGrpcRead', () => {
  it('retries transient failures', async () => {
    const listener = inTurn(
      (request) => request.socket.destroy(),
      respondStatus(14),
      respondOk,
    )

    await readBalance(await startServer(listener))
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['UNAVAILABLE', respondStatus(14)],
    ['ABORTED', respondStatus(10)],
    ['RESOURCE_EXHAUSTED', respondStatus(8)],
    ['DEADLINE_EXCEEDED', respondStatus(4)],
  ])('gives up on %s after two retries', async (code, respond) => {
    const listener = inTurn(respond)

    await expect(
      readBalance(await startServer(listener)),
    ).rejects.toMatchObject({ code })
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('retries HTTP 429 and reports its status', async () => {
    const listener = inTurn((_request, response) => {
      response.writeHead(429).end()
    })

    await expect(
      readBalance(await startServer(listener), { retries: 1 }),
    ).rejects.toMatchObject({ status: 429, code: 'RESOURCE_EXHAUSTED' })
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('reports HTTP 501 as unimplemented, without a retry', async () => {
    const listener = inTurn((_request, response) => {
      response.writeHead(501).end()
    })
    const error = await readBalance(await startServer(listener)).catch((e) => e)

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ status: 501, code: 'UNIMPLEMENTED' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('retries HTTP 502 as unavailable and maps other HTTP statuses via grpc-web', async () => {
    const badGateway = inTurn((_request, response) => {
      response.writeHead(502).end()
    })

    await expect(
      readBalance(await startServer(badGateway), { retries: 1 }),
    ).rejects.toMatchObject({ status: 502, code: 'UNAVAILABLE' })
    expect(badGateway).toHaveBeenCalledTimes(2)

    const precondition = inTurn((_request, response) => {
      response.writeHead(412).end()
    })

    await expect(
      readBalance(await startServer(precondition), { retries: 1 }),
    ).rejects.toMatchObject({ status: 412, code: 'FAILED_PRECONDITION' })
    expect(precondition).toHaveBeenCalledTimes(1)
  })

  it('does not retry other failures', async () => {
    const listener = inTurn(respondStatus(5))

    await expect(
      readBalance(await startServer(listener)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('backs off exponentially with jitter', async () => {
    const url = await startServer(respondStatus(14))
    const delays = async (random: number) => {
      const sleep = vi.fn(async (_ms: number) => undefined)

      await executeGrpcRead(
        balanceCall(url),
        { retries: 6 },
        { sleep, random: () => random },
      ).catch(() => undefined)

      return sleep.mock.calls.map(([ms]) => ms)
    }

    expect(await delays(0)).toEqual([100, 200, 400, 800, 1600, 2500])
    expect(await delays(1)).toEqual([200, 400, 800, 1600, 3200, 5000])
  })

  it('stops when aborted during a request', async () => {
    const controller = new AbortController()
    const listener = inTurn(() => controller.abort())
    const url = await startServer(listener)

    await expect(
      readBalance(url, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('stops when aborted between attempts', async () => {
    const controller = new AbortController()
    const listener = inTurn(respondStatus(14))
    const call = balanceCall(await startServer(listener))
    const read = executeGrpcRead(
      (options) => {
        setTimeout(() => controller.abort(), 50)

        return call(options)
      },
      { signal: controller.signal },
    )

    await expect(read).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('loadModule', () => {
  it('reports a chunk that can not be loaded as unavailable', async () => {
    const cause = new TypeError('Failed to fetch dynamically imported module')
    const error = await loadModule(async () => {
      throw cause
    }).catch((reason) => reason)

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ cause, code: 'UNAVAILABLE' })
  })
})

describe('executeGrpcWrite', () => {
  it('sends once, whatever the options and the failure', async () => {
    const listener = inTurn(respondStatus(14))
    const url = await startServer(listener)

    await expect(
      executeGrpcWrite(balanceCall(url), { retries: 5 }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not send when already aborted', async () => {
    const listener = inTurn(respondOk)
    const url = await startServer(listener)

    await expect(
      executeGrpcWrite(balanceCall(url), { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(listener).not.toHaveBeenCalled()
  })
})
