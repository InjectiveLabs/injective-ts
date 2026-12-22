import { describe, expect, it } from 'vitest'
import { MessageType } from '@protobuf-ts/runtime'
import { ServiceType } from '@protobuf-ts/runtime-rpc'
import { schemaDiff, schemaOf } from '../protoV2/scripts/verify.mjs'

const Coin = new MessageType('cosmos.base.v1beta1.Coin', [
  { no: 1, name: 'denom', kind: 'scalar', T: 9 },
])

const module = ({ fields, methods = [], status = { OK: 0, FAILED: 1 } }) => {
  const MsgSend = new MessageType('cosmos.bank.v1beta1.MsgSend', fields)

  return {
    MsgSend,
    Status: status,
    Msg: new ServiceType('cosmos.bank.v1beta1.Msg', [
      { name: 'Send', options: {}, I: MsgSend, O: Coin },
      ...methods,
    ]),
  }
}

const published = module({
  fields: [
    { no: 1, name: 'from_address', kind: 'scalar', T: 9 },
    {
      no: 3,
      name: 'amount',
      kind: 'message',
      repeat: 2,
      T: () => Coin,
      options: {
        'amino.encoding': 'legacy_coins',
        'gogoproto.nullable': false,
      },
    },
  ],
})

const diff = (after) => schemaDiff(schemaOf(published), schemaOf(after))

describe('schemaDiff', () => {
  it('accepts the same schema, ignoring option key order', () => {
    expect(
      diff(
        module({
          fields: [
            { no: 1, name: 'from_address', kind: 'scalar', T: 9 },
            {
              no: 3,
              name: 'amount',
              kind: 'message',
              repeat: 2,
              T: () => Coin,
              options: {
                'gogoproto.nullable': false,
                'amino.encoding': 'legacy_coins',
              },
            },
          ],
        }),
      ),
    ).toEqual({ removed: [], changed: [], added: [] })
  })

  it('lists additions without reporting them as changes', () => {
    expect(
      diff(
        module({
          fields: [
            ...published.MsgSend.fields,
            { no: 4, name: 'memo', kind: 'scalar', T: 9 },
          ],
          methods: [{ name: 'Burn', options: {}, I: Coin, O: Coin }],
          status: { OK: 0, FAILED: 1, PENDING: 2 },
        }),
      ),
    ).toEqual({
      removed: [],
      changed: [],
      added: [
        'cosmos.bank.v1beta1.MsgSend.memo (4)',
        'Status.PENDING',
        'cosmos.bank.v1beta1.Msg/Burn',
      ],
    })
  })

  it('reports removed fields, enum values and RPCs', () => {
    const { removed } = diff({
      MsgSend: new MessageType('cosmos.bank.v1beta1.MsgSend', [
        { no: 1, name: 'from_address', kind: 'scalar', T: 9 },
      ]),
      Status: { OK: 0 },
      Msg: new ServiceType('cosmos.bank.v1beta1.Msg', []),
    })

    expect(removed).toEqual([
      'cosmos.bank.v1beta1.MsgSend.amount (3)',
      'Status.FAILED',
      'cosmos.bank.v1beta1.Msg/Send',
    ])
  })

  it('reports retyped and renumbered items', () => {
    const { changed, removed } = diff(
      module({
        fields: [
          { no: 1, name: 'from_address', kind: 'scalar', T: 4 },
          {
            no: 3,
            name: 'amount',
            kind: 'message',
            repeat: 2,
            T: () => Coin,
            options: { 'amino.encoding': 'legacy_coins' },
          },
        ],
        status: { OK: 0, FAILED: 2 },
      }),
    )

    expect(changed).toEqual([
      'cosmos.bank.v1beta1.MsgSend.from_address (1)',
      'cosmos.bank.v1beta1.MsgSend.amount (3)',
      'Status.FAILED',
    ])
    expect(removed).toEqual([])
  })
})
