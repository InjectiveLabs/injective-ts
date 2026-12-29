import { it, expect, describe } from 'vitest'
import { parseRfqFills } from '@injectivelabs/client/rfq'
import { ValidationError, UnexpectedResponseError } from '@injectivelabs/client'
import { MAKER, createFillEvent } from './testing.js'
import type { TxEvent } from '@injectivelabs/client'

const MAINNET_CONTRACT = 'inj12stwq95jet57edcu4a65r48r46s9rzrs938n8k'

const toEvent = (attributes: Record<string, string>): TxEvent => ({
  type: 'wasm-rfq-accept-quote',
  attributes: Object.entries(attributes).map(([key, value]) => ({
    key,
    value,
  })),
})

const PARTIAL = toEvent({
  _contract_address: MAINNET_CONTRACT,
  version: '0.3.0',
  contract: 'rfq',
  rfq_id: '1798546855647',
  market_id:
    '0xd7671d6970d0e1932ea9df2f7452924fe5e9ef1fd992d0647c86fd25bf929224',
  taker: 'inj179tham9v3h44q0p2pd6wcdxg93e8zkhaglpgc5',
  execution_mode: 'direct',
  direction: 'Short',
  quantity: '"276.9"',
  margin: '"85.00027"',
  worst_price: '"2.7059"',
  quotes:
    '[{"maker":"inj1qudwd0xh0338e6jwj73uh7cypj257vp5kvcvxp","margin":"225.1392","price":"2.706","quantity":"249.6","expiry":{"ts":1798546858652},"signature":"FQe+fl2zIsaPI9IEnVylVsx0BOvxxkDa7zmv97LZ3r8VQHN4q0/bo52OIXXXRrRkjlzbu+gcc7u9G6AlDoc9+AA=","nonce":null,"min_fill_quantity":"3.7","sign_mode":"v2","evm_chain_id":1776}]',
  results:
    '[{"maker":"inj1qudwd0xh0338e6jwj73uh7cypj257vp5kvcvxp","q":"249.6","m":"76.61996169014084507"}]',
  unfilled_action: 'null',
  fallback_quantity: '"27.3"',
  fallback_margin: '"8.38030830985915493"',
  fallback_order_quantity: '"0"',
  fallback_dropped_quantity: '"0"',
  cid: 'null',
  msg_index: '0',
})

const SIGNED = toEvent({
  _contract_address: MAINNET_CONTRACT,
  version: '0.3.0',
  contract: 'rfq',
  rfq_id: '1798544045558',
  market_id:
    '0x0ee7ca44147bab6ec81ac293b5fe7915488e612af59964b2d663d6008d861dee',
  taker: 'inj1zv05422w9usf7psau2s85sgwu35csd457f2p7z',
  execution_mode: 'signed_rfq',
  direction: 'Long',
  quantity: '"0.00197"',
  margin: '"0"',
  worst_price: '"48553"',
  quotes:
    '[{"maker":"inj1t3es0ct69y069nd2udazmthxjv3f7z8440gg2u","margin":"31.726193333333333333","price":"48314","quantity":"0.00197","expiry":{"ts":1798544048078}},{"maker":"inj1qudwd0xh0338e6jwj73uh7cypj257vp5kvcvxp","margin":"4.765036","price":"48376","quantity":"0.00197","expiry":{"ts":1798544048565}}]',
  results:
    '[{"maker":"inj1t3es0ct69y069nd2udazmthxjv3f7z8440gg2u","q":"0.00197","m":"0"}]',
  unfilled_action: 'null',
  fallback_quantity: '"0"',
  fallback_order_quantity: '"0"',
  cid: '"tc-mobile-ios-1364afeaa484eb3c783b"',
  authz_msg_index: '0',
  msg_index: '0',
})

const parse = (events: readonly TxEvent[], contract?: string) =>
  parseRfqFills({ events, txHash: 'AB' }, { contract })

describe('parseRfqFills', () => {
  it('reads transactions of mainnet', () => {
    const transfer = { type: 'transfer', attributes: [] }

    expect(parse([transfer, PARTIAL, SIGNED])).toEqual([
      {
        txHash: 'AB',
        rfqId: 1798546855647n,
        marketId:
          '0xd7671d6970d0e1932ea9df2f7452924fe5e9ef1fd992d0647c86fd25bf929224',
        taker: 'inj179tham9v3h44q0p2pd6wcdxg93e8zkhaglpgc5',
        direction: 'short',
        quantity: '276.9',
        fills: [
          {
            maker: MAKER,
            price: '2.706',
            quantity: '249.6',
            margin: '76.61996169014084507',
          },
        ],
        skipped: [],
        filledQuantity: '249.6',
        averagePrice: '2.706',
        unfilledQuantity: '27.3',
        fallbackQuantity: '0',
      },
      expect.objectContaining({
        rfqId: 1798544045558n,
        filledQuantity: '0.00197',
        averagePrice: '48314',
        unfilledQuantity: '0',
        cid: 'tc-mobile-ios-1364afeaa484eb3c783b',
      }),
    ])
  })

  it('averages the fills and tells which quotes were skipped', () => {
    const other = 'inj1t3es0ct69y069nd2udazmthxjv3f7z8440gg2u'
    const event = createFillEvent({
      quantity: '"10"',
      quotes: JSON.stringify([
        { maker: MAKER, price: '24' },
        { maker: other, price: '25' },
        { maker: MAKER, price: '26' },
      ]),
      results: JSON.stringify([
        { maker: MAKER, q: '6', m: '30' },
        { maker: other, e: 'expired' },
        { maker: MAKER, q: '2', m: '10' },
      ]),
      unfilled_action: '{"limit":{"price":"25"}}',
      fallback_quantity: '"2"',
      fallback_order_quantity: '"1.5"',
    })

    expect(parse([event])).toMatchObject([
      {
        averagePrice: '24.5',
        filledQuantity: '8',
        unfilledQuantity: '2',
        fallbackQuantity: '1.5',
        skipped: [{ maker: other, reason: 'expired' }],
        fills: [
          { price: '24', quantity: '6' },
          { price: '26', quantity: '2' },
        ],
      },
    ])
  })

  it('has no average price when nothing was filled', () => {
    const [execution] = parse([
      createFillEvent({ results: '[]', fallback_quantity: '"10"' }),
    ])

    expect(execution).toMatchObject({ filledQuantity: '0', fills: [] })
    expect(execution).not.toHaveProperty('averagePrice')
  })

  it('ignores the events of other contracts', () => {
    const event = createFillEvent({ _contract_address: MAKER })

    expect(parse([event])).toEqual([])
    expect(parse([event], MAKER)).toHaveLength(1)
    expect(parse([createFillEvent()], MAKER)).toEqual([])
    expect(() => parse([event], 'invalid')).toThrow(ValidationError)
  })

  it('does not guess when the event is not what it knows', () => {
    const { attributes, type } = createFillEvent()

    expect(() =>
      parse([
        { type, attributes: attributes.filter(({ key }) => key !== 'results') },
      ]),
    ).toThrow(UnexpectedResponseError)
    expect(() => parse([createFillEvent({ quotes: '[]' })])).toThrow(
      UnexpectedResponseError,
    )
  })
})
