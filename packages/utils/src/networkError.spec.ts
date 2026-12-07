import { it, expect, describe } from 'vitest'
import { getAxiosNetworkErrorMetadata } from './networkError.js'

const createAxiosError = (props: Record<string, unknown>) =>
  Object.assign(new Error('Network Error'), { isAxiosError: true, ...props })

describe('getAxiosNetworkErrorMetadata', () => {
  it.each([
    'ERR_NETWORK',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENETDOWN',
    'EADDRNOTAVAIL',
    'EPIPE',
  ])('marks %s with a request and no response', (code) => {
    expect(
      getAxiosNetworkErrorMetadata(createAxiosError({ code, request: {} })),
    ).toEqual({ networkError: true })
  })

  it.each([
    'ECONNABORTED',
    'ETIMEDOUT',
    'ERR_CANCELED',
    'ERR_BAD_RESPONSE',
    'ERR_FR_TOO_MANY_REDIRECTS',
  ])('does not mark %s', (code) => {
    expect(
      getAxiosNetworkErrorMetadata(createAxiosError({ code, request: {} })),
    ).toBeUndefined()
  })

  it('does not mark an error that has a response', () => {
    expect(
      getAxiosNetworkErrorMetadata(
        createAxiosError({
          code: 'ERR_NETWORK',
          request: {},
          response: { status: 500 },
        }),
      ),
    ).toBeUndefined()
  })

  it('does not mark an error that never produced a request', () => {
    expect(
      getAxiosNetworkErrorMetadata(createAxiosError({ code: 'ERR_NETWORK' })),
    ).toBeUndefined()
  })

  it('does not mark errors that are not axios errors', () => {
    expect(
      getAxiosNetworkErrorMetadata(new TypeError('Failed to fetch')),
    ).toBeUndefined()
  })
})
