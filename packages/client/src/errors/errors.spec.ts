import * as v from 'valibot'
import { it, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import {
  ChainError,
  isNotFound,
  SignerError,
  TimeoutError,
  mapGrpcError,
  parseUserInput,
  decodeResponse,
  TransportError,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  HttpTransportError,
  InjectiveClientError,
  SequenceMismatchError,
  parseSequenceMismatch,
  UnexpectedResponseError,
} from './index.js'

const catchError = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }

  throw new Error('Expected it to throw')
}

describe('InjectiveClientError', () => {
  it('carries its metadata and cause', () => {
    const cause = new Error('cause')
    const error = new ChainError('out of gas', {
      cause,
      code: 11,
      codespace: 'sdk',
      txHash: 'ABC',
      rawLog: 'raw',
    })

    expect(error).toBeInstanceOf(InjectiveClientError)
    expect(error).toMatchObject({
      cause,
      code: 11,
      codespace: 'sdk',
      txHash: 'ABC',
      rawLog: 'raw',
      name: 'ChainError',
      message: 'out of gas',
    })
    expect('cause' in new ChainError('no cause')).toBe(false)
  })
})

describe('makeErrorGuard', () => {
  it('matches the listed classes and their subclasses', () => {
    const guard = makeErrorGuard(ValidationError, SignerError)

    expect(guard.isError(new ValidationError('x'))).toBe(true)
    expect(guard.isError(new UserRejectedError('x'))).toBe(true)
    expect(guard.isError(new TransportError('x'))).toBe(false)
    expect(guard.isError(new Error('x'))).toBe(false)
    expect(guard.isError(undefined)).toBe(false)
  })
})

describe('parseUserInput', () => {
  const schema = v.object({
    to: v.pipe(v.string(), v.minLength(1, 'Required')),
    coins: v.array(v.object({ amount: v.string() })),
  })

  it('returns the parsed output', () => {
    const input = { to: 'inj1', coins: [{ amount: '1' }] }

    expect(parseUserInput(schema, input)).toEqual(input)
  })

  it('lists every issue with its path', () => {
    const error = catchError(() =>
      parseUserInput(schema, { to: '', coins: [{ amount: 1 }] }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      issues: [{ path: 'to', message: 'Required' }, { path: 'coins.0.amount' }],
    })
  })
})

describe('decodeResponse', () => {
  it('returns what was decoded', () => {
    expect(decodeResponse(() => 5n)).toBe(5n)
  })

  it('has one error for whatever can not be decoded', () => {
    const cause = new SyntaxError('Cannot convert 1.5 to a BigInt')
    const error = catchError(() =>
      decodeResponse(() => {
        throw cause
      }),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(error).toMatchObject({ cause })
  })

  it('keeps errors of the client', () => {
    const error = new UnexpectedResponseError('The grant is incomplete')

    expect(
      catchError(() =>
        decodeResponse(() => {
          throw error
        }),
      ),
    ).toBe(error)
  })
})

describe('isNotFound', () => {
  it.each([
    [true, new GrpcTransportError('no', { code: 'NOT_FOUND' })],
    [false, new GrpcTransportError('no', { code: 'NOT_FOUND', status: 404 })],
    [false, new GrpcTransportError('no', { code: 'INTERNAL' })],
    [false, new ChainError('no', { code: 5 })],
    [false, Object.assign(new Error('no'), { code: 'NOT_FOUND' })],
    [false, undefined],
  ])('is %s for %o', (expected, error) => {
    expect(isNotFound(error)).toBe(expected)
  })
})

describe('mapGrpcError', () => {
  it('maps a gRPC status and decodes its message', () => {
    const cause = new RpcError('denom%20not%20found', 'NOT_FOUND')
    const error = mapGrpcError(cause, { txHash: 'ABC' })

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({
      cause,
      txHash: 'ABC',
      code: 'NOT_FOUND',
      message: 'denom not found',
    })
    expect(mapGrpcError(new RpcError('100%', 'INTERNAL')).message).toBe('100%')
  })

  it('maps deadlines and aborts', () => {
    expect(
      mapGrpcError(new RpcError('late', 'DEADLINE_EXCEEDED')),
    ).toBeInstanceOf(TimeoutError)
    expect(
      mapGrpcError(new DOMException('late', 'TimeoutError')),
    ).toBeInstanceOf(TimeoutError)
    expect(mapGrpcError(new DOMException('stop', 'AbortError'))).toMatchObject({
      name: 'GrpcTransportError',
      code: 'CANCELLED',
    })
  })

  it('keeps the HTTP status', () => {
    const rpcError = Object.assign(new RpcError('HTTP 429', 'UNAVAILABLE'), {
      cause: new HttpTransportError('HTTP 429', { status: 429 }),
    })

    expect(mapGrpcError(rpcError)).toMatchObject({ status: 429 })
  })

  it('recognizes a sequence mismatch', () => {
    const error = mapGrpcError(
      new RpcError(
        'account sequence mismatch, expected 10, got 9: incorrect account sequence',
        'UNKNOWN',
      ),
    )

    expect(error).toBeInstanceOf(SequenceMismatchError)
    expect(error).toMatchObject({
      code: 32,
      codespace: 'sdk',
      gotSequence: 9n,
      expectedSequence: 10n,
    })
  })

  it('does not wrap client errors again', () => {
    const error = new ValidationError('x')

    expect(mapGrpcError(error)).toBe(error)
  })
})

describe('parseSequenceMismatch', () => {
  it('works without the numbers', () => {
    const error = parseSequenceMismatch('incorrect account sequence')

    expect(error).toBeInstanceOf(SequenceMismatchError)
    expect(error?.expectedSequence).toBeUndefined()
  })

  it('ignores other failures', () => {
    expect(parseSequenceMismatch('out of gas')).toBeUndefined()
  })
})
