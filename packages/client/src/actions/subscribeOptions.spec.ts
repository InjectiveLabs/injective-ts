import { it, expect, describe } from 'vitest'
import { spot } from './spot/index.js'
import { createTestChain } from './testing.js'
import { portfolio } from './portfolio/index.js'
import { derivatives } from './derivatives/index.js'
import type { SubscribeOptions } from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const marketId = `0x${'a1'.repeat(32)}`
const marketIds = [marketId]
const { calls, reader } = createTestChain()
const spotScope = spot()(reader).spot
const portfolioScope = portfolio()(reader).portfolio
const derivativesScope = derivatives()(reader).derivatives

const SUBSCRIPTIONS: readonly [
  string,
  (options: SubscribeOptions) => object,
][] = [
  [
    'spot.subscribeOrderbook',
    (options) => spotScope.subscribeOrderbook({ marketId }, options),
  ],
  [
    'spot.subscribeOrders',
    (options) => spotScope.subscribeOrders({ marketIds }, options),
  ],
  [
    'spot.subscribeTrades',
    (options) => spotScope.subscribeTrades({ marketIds }, options),
  ],
  [
    'derivatives.subscribeOrderbook',
    (options) => derivativesScope.subscribeOrderbook({ marketId }, options),
  ],
  [
    'derivatives.subscribeOrders',
    (options) => derivativesScope.subscribeOrders({ marketIds }, options),
  ],
  [
    'derivatives.subscribePositions',
    (options) => derivativesScope.subscribePositions({ marketIds }, options),
  ],
  [
    'portfolio.subscribePortfolio',
    (options) =>
      portfolioScope.subscribePortfolio({ address: ADDRESS }, options),
  ],
]

const INVALID_OPTIONS = [
  { maxBufferSize: 0 },
  { maxBufferSize: 1.5 },
  { maxBufferSize: Infinity },
  { idleTimeoutMs: -1 },
  { idleTimeoutMs: NaN },
  { idleTimeoutMs: Infinity },
  { maxReconnectAttempts: -1 },
  { maxReconnectAttempts: 0.5 },
  { maxReconnectAttempts: NaN },
]

describe.each(SUBSCRIPTIONS)('%s', (_name, subscribe) => {
  it.each(INVALID_OPTIONS)('rejects %o when called', (options) => {
    expect(() => subscribe(options)).toThrow(
      expect.objectContaining({
        name: 'ValidationError',
        issues: [expect.objectContaining({ path: Object.keys(options)[0] })],
      }),
    )
    expect(calls).toEqual([])
  })

  it('takes the limits', () => {
    expect(() =>
      subscribe({
        idleTimeoutMs: 0,
        maxBufferSize: 1,
        maxReconnectAttempts: 0,
      }),
    ).not.toThrow()
  })
})
