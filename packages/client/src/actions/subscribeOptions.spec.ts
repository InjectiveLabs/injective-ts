import { it, expect, describe } from 'vitest'
import { spot } from './spot/index.js'
import { createTestChain } from './testing.js'
import { portfolio } from './portfolio/index.js'
import { ValidationError } from '../errors/index.js'
import { derivatives } from './derivatives/index.js'
import { assertSubscribeOptions } from './schemas.js'
import type { SubscribeOptions } from '../types/index.js'

const ADDRESS = 'inj1rfjz7r3u8t65teavh5utquj3kwvsj983f4596g'
const marketId = `0x${'a1'.repeat(32)}`
const marketIds = [marketId]
const { reader } = createTestChain()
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

it.each(SUBSCRIPTIONS)('%s checks its options when called', (_name, run) => {
  expect(() => run({ maxBufferSize: 0 })).toThrow(ValidationError)
})

describe('assertSubscribeOptions', () => {
  it.each([
    { maxBufferSize: 0 },
    { maxBufferSize: 1.5 },
    { maxBufferSize: Infinity },
    { idleTimeoutMs: -1 },
    { idleTimeoutMs: NaN },
    { idleTimeoutMs: Infinity },
    { maxReconnectAttempts: -1 },
    { maxReconnectAttempts: 0.5 },
    { maxReconnectAttempts: NaN },
  ])('rejects %o', (options) => {
    expect(() => assertSubscribeOptions(options)).toThrow(
      expect.objectContaining({
        name: 'ValidationError',
        issues: [expect.objectContaining({ path: Object.keys(options)[0] })],
      }),
    )
  })

  it('takes the limits', () => {
    expect(() =>
      assertSubscribeOptions({
        idleTimeoutMs: 0,
        maxBufferSize: 1,
        maxReconnectAttempts: 0,
      }),
    ).not.toThrow()
  })
})
