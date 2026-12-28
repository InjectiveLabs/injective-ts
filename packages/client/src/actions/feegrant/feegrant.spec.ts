import { RpcError } from '@protobuf-ts/runtime-rpc'
import { vi, it, expect, describe, afterEach, expectTypeOf } from 'vitest'
import {
  MsgGrantAllowance,
  MsgRevokeAllowance,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import {
  BasicAllowance,
  PeriodicAllowance,
  AllowedMsgAllowance,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/feegrant_pb'
import { ethToInjective, injectiveToEth } from '../../encoding/index.js'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  ValidationError,
  GrpcTransportError,
  HttpTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import {
  grant,
  revoke,
  feegrant,
  prepareGrant,
  prepareRevoke,
  fetchAllowance,
  listAllowances,
  GrantAllowanceError,
  FetchAllowanceError,
  RevokeAllowanceError,
  listAllowancesByGranter,
} from './index.js'
import type { Signer } from '../../types/index.js'
import type { FeeAllowanceInput, DecodedPeriodicAllowance } from './index.js'

const { address: SENDER } = await signer.getAccount()
const GRANTER = ethToInjective(`0x${'11'.repeat(20)}`)
const GRANTEE = ethToInjective(`0x${'22'.repeat(20)}`)
const PARTIES = { granter: GRANTER, grantee: GRANTEE }
const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend'

const EXPIRATION = new Date('2030-01-01T00:00:00Z')
const RFC3339 = '2030-01-01T00:00:00Z'
const COINS = [{ denom: 'inj', amount: 5n }]
const JSON_COINS = [{ denom: 'inj', amount: '5' }]

const BASIC = {
  type: 'basic',
  spendLimit: COINS,
  expiration: EXPIRATION,
} as const satisfies FeeAllowanceInput
const PERIODIC = {
  type: 'periodic',
  basic: { spendLimit: COINS, expiration: EXPIRATION },
  periodSeconds: 86_400n,
  periodSpendLimit: COINS,
  periodCanSpend: [{ denom: 'inj', amount: 2n }],
  periodReset: EXPIRATION,
} as const satisfies FeeAllowanceInput
const ALLOWED_MSG = {
  type: 'allowedMsg',
  allowance: BASIC,
  allowedMessages: [MSG_SEND],
} as const satisfies FeeAllowanceInput

const prepare = (allowance: FeeAllowanceInput) =>
  prepareGrant(createTestChain().reader, {
    granter: injectiveToEth(GRANTER),
    grantee: injectiveToEth(GRANTEE),
    allowance,
  })

const encodeAllowance = async (allowance: FeeAllowanceInput) =>
  MsgGrantAllowance.fromBinary((await prepare(allowance)).value).allowance!

describe('fetchAllowance', () => {
  it('returns the allowance, with either form of an address', async () => {
    const allowance = await encodeAllowance(BASIC)
    const { calls, reader } = createTestChain({
      Allowance: () => ({ allowance: { ...PARTIES, allowance } }),
    })

    expect(
      await fetchAllowance(reader, {
        granter: injectiveToEth(GRANTER),
        grantee: injectiveToEth(GRANTEE),
      }),
    ).toEqual({ ...PARTIES, allowance: BASIC })
    expect(calls[0]!.request).toEqual(PARTIES)
  })

  it.each([
    ['INTERNAL', 'fee-grant not found: not found'],
    ['INTERNAL', 'fee-grant%20not%20found%3A%20not%20found'],
    ['NOT_FOUND', 'not found'],
  ])('is undefined without one (%s: %s)', async (code, message) => {
    const { reader } = createTestChain({
      Allowance: () => Promise.reject(new RpcError(message, code)),
    })

    expect(await fetchAllowance(reader, PARTIES)).toBeUndefined()
  })

  it.each([
    ['another failure', new RpcError('boom', 'INTERNAL')],
    ['a denied request', new RpcError('key not found', 'PERMISSION_DENIED')],
    [
      'a 404 of the HTTP server',
      Object.assign(new RpcError('Not Found', 'NOT_FOUND'), {
        cause: new HttpTransportError('Not Found', { status: 404 }),
      }),
    ],
  ])('surfaces %s', async (_case, failure) => {
    const { reader } = createTestChain({
      Allowance: () => Promise.reject(failure),
    })
    const error = await catchError(() => fetchAllowance(reader, PARTIES))

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(FetchAllowanceError.isError(error)).toBe(true)
  })

  it('rejects invalid input without a request', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      fetchAllowance(reader, { ...PARTIES, granter: 'nope' }),
    )

    expect(error).toMatchObject({ issues: [{ path: 'granter' }] })
    expect(calls).toEqual([])
  })
})

describe.each([
  ['Allowances', 'grantee'],
  ['AllowancesByGranter', 'granter'],
] as const)('list%s', (method, field) => {
  const list = (reader: ReturnType<typeof createTestChain>['reader']) =>
    field === 'grantee'
      ? listAllowances(reader, { grantee: injectiveToEth(GRANTEE), limit: 1 })
      : listAllowancesByGranter(reader, {
          granter: injectiveToEth(GRANTER),
          limit: 1,
        })

  it('follows the pages', async () => {
    const [basic, periodic] = await Promise.all([
      encodeAllowance(BASIC),
      encodeAllowance(PERIODIC),
    ])
    const nextKey = new Uint8Array([0, 255])
    const { calls, reader } = createTestChain({
      [method]: ({ pagination }) =>
        pagination.key.length > 0
          ? { allowances: [{ ...PARTIES, allowance: periodic }] }
          : {
              allowances: [{ ...PARTIES, allowance: basic }],
              pagination: { nextKey },
            },
    })
    const records = []

    for await (const { items } of list(reader)) {
      records.push(...items)
    }

    expect(records).toEqual([
      { ...PARTIES, allowance: BASIC },
      { ...PARTIES, allowance: PERIODIC },
    ])
    expect(calls[1]!.request).toMatchObject({
      [field]: PARTIES[field],
      pagination: { limit: 1n, key: nextKey },
    })
  })
})

describe('decoding', () => {
  const decode = async (allowance?: { typeUrl: string; value: Uint8Array }) => {
    const { reader } = createTestChain({
      Allowance: () => ({ allowance: { ...PARTIES, allowance } }),
    })

    return (await fetchAllowance(reader, PARTIES))!.allowance
  }

  it.each<FeeAllowanceInput>([
    { type: 'basic' },
    BASIC,
    PERIODIC,
    { ...PERIODIC, basic: {}, periodCanSpend: [] },
    ALLOWED_MSG,
    { ...ALLOWED_MSG, allowance: PERIODIC },
  ])('returns what was granted: $type', async (allowance) => {
    expect(await decode(await encodeAllowance(allowance))).toEqual(allowance)
  })

  it('keeps what it does not know, nested or not', async () => {
    const unknown = { typeUrl: '/new.Allowance', value: new Uint8Array([1]) }
    const nested = {
      typeUrl: '/cosmos.feegrant.v1beta1.AllowedMsgAllowance',
      value: AllowedMsgAllowance.toBinary({
        allowance: unknown,
        allowedMessages: [MSG_SEND],
      }),
    }

    expect(await decode(unknown)).toEqual({ type: 'unknown', ...unknown })
    expect(await decode(nested)).toEqual({ type: 'unknown', ...nested })
  })

  it('rejects what it can not read', async () => {
    const { typeUrl } = await encodeAllowance(BASIC)

    for (const value of [
      new Uint8Array([0xff, 0xff]),
      BasicAllowance.toBinary({ spendLimit: [{ denom: 'inj', amount: 'x' }] }),
    ]) {
      const error = await catchError(() => decode({ typeUrl, value }))

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error).toHaveProperty('cause')
      expect(FetchAllowanceError.isError(error)).toBe(true)
    }
  })

  it('always tells the state of a period', async () => {
    const { typeUrl, value } = await encodeAllowance(PERIODIC)
    const { basic, periodReset, ...known } = PeriodicAllowance.fromBinary(value)

    expect(
      await decode({
        typeUrl,
        value: PeriodicAllowance.toBinary({ ...known, periodReset }),
      }),
    ).toEqual({ ...PERIODIC, basic: {} })
    await expect(
      decode({
        typeUrl,
        value: PeriodicAllowance.toBinary({ ...known, basic }),
      }),
    ).rejects.toThrow(UnexpectedResponseError)

    type State = Pick<
      DecodedPeriodicAllowance,
      'basic' | 'periodReset' | 'periodCanSpend'
    >

    expectTypeOf<State>().toEqualTypeOf<Required<State>>()
    expectTypeOf<State['periodReset']>().toEqualTypeOf<Date>()
  })

  it('rejects a record without an allowance', async () => {
    await expect(decode()).rejects.toThrow(UnexpectedResponseError)
  })
})

describe('prepareGrant', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const BASIC_JSON = {
    '@type': '/cosmos.feegrant.v1beta1.BasicAllowance',
    spend_limit: JSON_COINS,
    expiration: RFC3339,
  }
  const BASIC_AMINO = {
    type: 'cosmos-sdk/BasicAllowance',
    value: { spend_limit: JSON_COINS, expiration: RFC3339 },
  }
  const PERIODIC_FIELDS = {
    basic: { spend_limit: JSON_COINS, expiration: RFC3339 },
    period: '86400s',
    period_spend_limit: JSON_COINS,
    period_can_spend: [{ denom: 'inj', amount: '2' }],
    period_reset: RFC3339,
  }

  it.each<[string, FeeAllowanceInput, object, object]>([
    ['basic', BASIC, BASIC_JSON, BASIC_AMINO],
    [
      'unlimited',
      { type: 'basic' },
      { ...BASIC_JSON, spend_limit: [], expiration: null },
      { type: 'cosmos-sdk/BasicAllowance', value: { spend_limit: [] } },
    ],
    [
      'periodic',
      PERIODIC,
      {
        '@type': '/cosmos.feegrant.v1beta1.PeriodicAllowance',
        ...PERIODIC_FIELDS,
      },
      {
        type: 'cosmos-sdk/PeriodicAllowance',
        value: { ...PERIODIC_FIELDS, period: '86400000000000' },
      },
    ],
    [
      'allowedMsg',
      ALLOWED_MSG,
      {
        '@type': '/cosmos.feegrant.v1beta1.AllowedMsgAllowance',
        allowance: BASIC_JSON,
        allowed_messages: [MSG_SEND],
      },
      {
        type: 'cosmos-sdk/AllowedMsgAllowance',
        value: { allowance: BASIC_AMINO, allowed_messages: [MSG_SEND] },
      },
    ],
  ])('encodes a %s allowance', async (_name, allowance, proto, amino) => {
    const msg = await prepare(allowance)

    expect(msg.typeUrl).toBe('/cosmos.feegrant.v1beta1.MsgGrantAllowance')
    expect(MsgGrantAllowance.fromBinary(msg.value)).toMatchObject(PARTIES)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': msg.typeUrl, ...PARTIES, allowance: proto }),
    )
    expect(msg.toAmino!()).toStrictEqual({
      type: 'cosmos-sdk/MsgGrantAllowance',
      value: { ...PARTIES, allowance: amino },
    })
  })

  it('starts the first period now, with all of its limit', async () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00.750Z') })

    const allowance: FeeAllowanceInput = {
      type: 'periodic',
      periodSeconds: 3_600n,
      periodSpendLimit: COINS,
    }
    const msg = await prepare(allowance)
    const { value } = MsgGrantAllowance.fromBinary(msg.value).allowance!
    const fields = {
      period_can_spend: JSON_COINS,
      period_reset: '2030-01-01T01:00:00Z',
    }

    expect(PeriodicAllowance.fromBinary(value)).toEqual({
      basic: { spendLimit: [], expiration: undefined },
      period: { seconds: 3_600n, nanos: 0 },
      periodSpendLimit: JSON_COINS,
      periodCanSpend: JSON_COINS,
      periodReset: { seconds: 1893459600n, nanos: 0 },
    })
    expect(msg.toProtoJson!()).toMatchObject({
      allowance: { basic: { spend_limit: [], expiration: null }, ...fields },
    })
    expect(msg.toAmino!().value).toMatchObject({ allowance: { value: fields } })
  })

  it.each<[string, FeeAllowanceInput, boolean]>([
    ['periodic', PERIODIC, true],
    ['nested periodic', { ...ALLOWED_MSG, allowance: PERIODIC }, true],
    ['unlimited', { type: 'basic', expiration: EXPIRATION }, true],
    [
      'nested unlimited',
      { ...ALLOWED_MSG, allowance: { type: 'basic' } },
      true,
    ],
    ['basic', BASIC, false],
    ['nested basic', ALLOWED_MSG, false],
  ])(
    'tells whether EIP-712 V1 lacks support: %s',
    async (_name, allowance, expected) => {
      const msg = await prepare(allowance)

      expect(msg.eip712V1UnsupportedReason !== undefined).toBe(expected)
    },
  )

  it.each([
    [{ type: 'unknown' }, 'type'],
    [
      { ...BASIC, spendLimit: [{ denom: 'inj', amount: 0n }] },
      'spendLimit.0.amount',
    ],
    [{ ...BASIC, spendLimit: [...COINS, ...COINS] }, 'spendLimit'],
    [{ ...BASIC, expiration: new Date(-1) }, 'expiration'],
    [{ ...PERIODIC, periodSeconds: 0n }, 'periodSeconds'],
    [{ ...PERIODIC, periodSeconds: 9_223_372_037n }, 'periodSeconds'],
    [{ ...PERIODIC, periodSpendLimit: [] }, 'periodSpendLimit'],
    [
      { ...PERIODIC, periodSpendLimit: [{ denom: 'usdt', amount: 1n }] },
      'periodSpendLimit',
    ],
    [{ ...ALLOWED_MSG, allowedMessages: [] }, 'allowedMessages'],
    [{ ...ALLOWED_MSG, allowedMessages: ['MsgSend'] }, 'allowedMessages.0'],
    [{ ...ALLOWED_MSG, allowance: ALLOWED_MSG }, 'allowance.type'],
  ])('rejects %o', async (allowance, path) => {
    const error = await catchError(() =>
      prepare(allowance as FeeAllowanceInput),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: `allowance.${path}` }] })
  })
})

describe('prepareRevoke', () => {
  it('encodes the message for every way of signing', async () => {
    const msg = await prepareRevoke(createTestChain().reader, PARTIES)

    expect(MsgRevokeAllowance.fromBinary(msg.value)).toEqual(PARTIES)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({
        '@type': '/cosmos.feegrant.v1beta1.MsgRevokeAllowance',
        ...PARTIES,
      }),
    )
    expect(msg.toAmino!()).toEqual({
      type: 'cosmos-sdk/MsgRevokeAllowance',
      value: PARTIES,
    })
  })
})

describe('writes', () => {
  it('grants and revokes as the signer', async () => {
    const chain = createTestChain()
    const context = chain.connect()
    const receipt = await grant(
      context,
      { grantee: GRANTEE, allowance: BASIC },
      FIXED_TX,
    )
    const handle = await revoke(
      context,
      { grantee: GRANTEE },
      { ...FIXED_TX, confirm: 'broadcast' },
    )
    const [granted, revoked] = chain.accepted.map(
      ({ body }) => body.messages[0]!,
    )

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect([receipt.txHash, handle.txHash]).toEqual(
      chain.accepted.map(({ hash }) => hash),
    )
    expect(MsgGrantAllowance.fromBinary(granted!.value).granter).toBe(SENDER)
    expect(MsgRevokeAllowance.fromBinary(revoked!.value)).toEqual({
      granter: SENDER,
      grantee: GRANTEE,
    })
  })

  it.each([
    ['granter', { granter: GRANTER }, {}],
    ['grantee', { grantee: 'nope' }, {}],
    ['confirm', {}, { confirm: 'later' }],
  ])('rejects an invalid %s before anything else', async (path, bad, opts) => {
    const { calls, connect } = createTestChain()
    const unusable: Signer = {
      type: 'digest',
      getAccount: () => expect.unreachable(),
      signDigest: () => expect.unreachable(),
    }
    const parties = { grantee: GRANTEE, ...bad }
    const grantError = await catchError(() =>
      grant(
        connect(unusable),
        { ...parties, allowance: BASIC },
        opts as object,
      ),
    )
    const revokeError = await catchError(() =>
      revoke(connect(unusable), parties, opts as object),
    )

    expect(grantError).toMatchObject({ issues: [{ path }] })
    expect(revokeError).toMatchObject({ issues: [{ path }] })
    expect(GrantAllowanceError.isError(grantError)).toBe(true)
    expect(RevokeAllowanceError.isError(revokeError)).toBe(true)
    expect(calls).toEqual([])
  })

  it('rejects an allowance for the signer itself', async () => {
    const { accepted, connect } = createTestChain()
    const error = await catchError(() =>
      grant(connect(), { grantee: SENDER, allowance: BASIC }, FIXED_TX),
    )

    expect(error).toMatchObject({ issues: [{ path: 'grantee' }] })
    expect(accepted).toEqual([])
  })
})

describe('feegrant', () => {
  const READ_ACTIONS = [
    'fetchAllowance',
    'listAllowances',
    'listAllowancesByGranter',
    'prepareGrant',
    'prepareRevoke',
  ]

  it('can prepare but not send without a signer', async () => {
    const scope = feegrant()(createTestChain().reader)

    expect(Object.keys(scope)).toEqual(['feegrant'])
    expect(Object.keys(scope.feegrant).sort()).toEqual(READ_ACTIONS)
    expect(await scope.feegrant.prepareRevoke(PARTIES)).toHaveProperty(
      'typeUrl',
    )
  })

  it('sends with a signer', async () => {
    const scope = feegrant()(createTestChain().connect())
    const { height } = await scope.feegrant.grant(
      { grantee: GRANTEE, allowance: BASIC },
      FIXED_TX,
    )

    expect(Object.keys(scope.feegrant).sort()).toEqual(
      [...READ_ACTIONS, 'grant', 'revoke'].sort(),
    )
    expect(height).toBe(BLOCK_HEIGHT)
  })
})
