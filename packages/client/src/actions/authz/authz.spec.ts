import { it, expect, describe } from 'vitest'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { SendAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/authz_pb'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import {
  MsgExec,
  MsgGrant,
  MsgRevoke,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import {
  MaxFundsLimit,
  ContractExecutionAuthorization,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/authz_pb'
import { toProtoAny } from '../encodeMsg.js'
import { encodeProtoMsg } from '../../encoding/encodeProtoMsg.js'
import { ethToInjective, injectiveToEth } from '../../encoding/index.js'
import { signer, FIXED_TX, catchError, createTestChain } from '../testing.js'
import {
  hashTypedData,
  stringifyV2Msgs,
  buildEip712V1TypedData,
} from '../../encoding/eip712.js'
import {
  ValidationError,
  GrpcTransportError,
  HttpTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import {
  exec,
  authz,
  grant,
  revoke,
  ExecError,
  listGrants,
  prepareExec,
  prepareGrant,
  prepareRevoke,
  ListGrantsError,
  listGranterGrants,
  listGranteeGrants,
  GrantAuthorizationError,
  RevokeAuthorizationError,
} from './index.js'
import type { Signer, EncodedMsg, SdkMsgLike } from '../../types/index.js'
import type {
  AuthorizationInput,
  ContractGrantLimit,
  ContractGrantFilter,
} from './index.js'

const { address: SENDER } = await signer.getAccount()
const GRANTER = ethToInjective(`0x${'11'.repeat(20)}`)
const GRANTEE = ethToInjective(`0x${'22'.repeat(20)}`)
const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend'
const EXPIRATION = new Date('2030-01-01T00:00:00Z')

const GENERIC: AuthorizationInput = { type: 'generic', msgTypeUrl: MSG_SEND }

const MAX_CALLS: ContractGrantLimit = { type: 'maxCalls', remaining: 9n }
const MAX_FUNDS: ContractGrantLimit = {
  type: 'maxFunds',
  amounts: [
    { denom: 'inj', amount: 5n },
    { denom: 'peggy0xabc', amount: 7n },
  ],
}
const COMBINED: ContractGrantLimit = {
  type: 'combined',
  callsRemaining: 9n,
  amounts: [{ denom: 'inj', amount: 5n }],
}

const ALLOW_ALL: ContractGrantFilter = { type: 'allowAll' }
const KEYS: ContractGrantFilter = {
  type: 'acceptedKeys',
  keys: ['swap', 'claim'],
}
const MESSAGES: ContractGrantFilter = {
  type: 'acceptedMessages',
  messages: ['{"claim":{}, "note":"<a>"}'],
}

const contractGrant = (
  type: 'contractExecution' | 'contractExecutionCompat',
  limit: ContractGrantLimit,
  filter: ContractGrantFilter,
): AuthorizationInput => ({
  type,
  grants: [{ contract: CONTRACT, limit, filter }],
})

const encodeGrant = async (authorization: AuthorizationInput) => {
  const msg = await prepareGrant(createTestChain().reader, {
    granter: GRANTER,
    grantee: GRANTEE,
    authorization,
  })

  return MsgGrant.fromBinary(msg.value).grant!
}

const sendFrom = (from: string): EncodedMsg =>
  encodeProtoMsg({
    type: MsgSend,
    eip712V1FieldTypes: {},
    aminoType: 'cosmos-sdk/MsgSend',
    message: {
      fromAddress: from,
      toAddress: GRANTEE,
      amount: [{ denom: 'inj', amount: '5' }],
    },
  })

const collect = async <T>(pages: AsyncIterable<{ items: readonly T[] }>) => {
  const collected: T[] = []

  for await (const { items } of pages) {
    collected.push(...items)
  }

  return collected
}

describe('listGrants', () => {
  const REQUEST = { granter: GRANTER, grantee: GRANTEE }

  it('follows the pages, with either form of an address', async () => {
    const authorization = (await encodeGrant(GENERIC)).authorization
    const nextKey = new Uint8Array([0, 255])
    const { calls, reader } = createTestChain({
      Grants: ({ pagination }) =>
        pagination.key.length > 0
          ? { grants: [{ authorization }] }
          : {
              grants: [
                {
                  authorization,
                  expiration: { seconds: 1893456000n, nanos: 0 },
                },
              ],
              pagination: { nextKey },
            },
    })
    const grants = await collect(
      listGrants(reader, {
        granter: injectiveToEth(GRANTER),
        grantee: injectiveToEth(GRANTEE),
        limit: 1,
        reverse: true,
      }),
    )

    expect(grants).toEqual([
      { ...REQUEST, authorization: GENERIC, expiration: EXPIRATION },
      { ...REQUEST, authorization: GENERIC },
    ])
    expect(grants[1]).not.toHaveProperty('expiration')
    expect(calls[1]!.request).toMatchObject({
      ...REQUEST,
      msgTypeUrl: '',
      pagination: { limit: 1n, reverse: true, key: nextKey },
    })
  })

  it.each([
    [
      'UNKNOWN',
      `codespace authz code 2: authorization not found: ${MSG_SEND} type`,
    ],
    ['UNKNOWN', 'no%20authorization%20found'],
    ['NOT_FOUND', 'nothing here'],
  ])('is empty without the grant asked for (%s: %s)', async (code, message) => {
    const { calls, reader } = createTestChain({
      Grants: () => {
        throw new RpcError(message, code)
      },
    })
    const grants = listGrants(reader, { ...REQUEST, msgTypeUrl: MSG_SEND })

    expect(await grants.firstPage()).toEqual({ items: [] })
    expect(calls[0]!.request.msgTypeUrl).toBe(MSG_SEND)
  })

  it.each([
    ['another failure', MSG_SEND, new RpcError('boom', 'INTERNAL')],
    ['no message type', undefined, new RpcError('nothing', 'NOT_FOUND')],
    [
      'a 404 of the HTTP server',
      MSG_SEND,
      Object.assign(new RpcError('Not Found', 'NOT_FOUND'), {
        cause: new HttpTransportError('Not Found', { status: 404 }),
      }),
    ],
  ])('surfaces %s', async (_case, msgTypeUrl, failure) => {
    const { reader } = createTestChain({
      Grants: () => Promise.reject(failure),
    })
    const error = await catchError(() =>
      listGrants(reader, { ...REQUEST, msgTypeUrl }).firstPage(),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(ListGrantsError.isError(error)).toBe(true)
  })

  it('rejects invalid input without a request', () => {
    const { calls, reader } = createTestChain()

    expect(() =>
      listGrants(reader, { ...REQUEST, grantee: 'inj1nope' }),
    ).toThrow(ValidationError)
    expect(() =>
      listGrants(reader, { ...REQUEST, msgTypeUrl: 'MsgSend' }),
    ).toThrow('Expected a type URL')
    expect(calls).toEqual([])
  })
})

describe.each([
  ['GranterGrants', 'granter'],
  ['GranteeGrants', 'grantee'],
] as const)('list%s', (method, field) => {
  const list = (reader: ReturnType<typeof createTestChain>['reader']) =>
    field === 'granter'
      ? listGranterGrants(reader, { granter: injectiveToEth(GRANTER) })
      : listGranteeGrants(reader, { grantee: injectiveToEth(GRANTEE) })

  it('returns both accounts of every grant', async () => {
    const { authorization } = await encodeGrant(GENERIC)
    const { calls, reader } = createTestChain({
      [method]: () => ({
        grants: [{ granter: GRANTER, grantee: GRANTEE, authorization }],
      }),
    })

    expect(await collect(list(reader))).toEqual([
      { granter: GRANTER, grantee: GRANTEE, authorization: GENERIC },
    ])
    expect(calls[0]!.request[field]).toBe(
      field === 'granter' ? GRANTER : GRANTEE,
    )
  })
})

describe('decoding', () => {
  const decode = async (authorization?: {
    typeUrl: string
    value: Uint8Array
  }) => {
    const { reader } = createTestChain({
      GranterGrants: () => ({ grants: [{ authorization }] }),
    })
    const { items } = await listGranterGrants(reader, {
      granter: GRANTER,
    }).firstPage()

    return items[0]!.authorization
  }

  it.each([
    GENERIC,
    contractGrant('contractExecutionCompat', MAX_CALLS, ALLOW_ALL),
    contractGrant('contractExecutionCompat', MAX_FUNDS, KEYS),
    contractGrant('contractExecution', COMBINED, MESSAGES),
  ])('returns what was granted: %o', async (authorization) => {
    const encoded = await encodeGrant(authorization)

    expect(await decode(encoded.authorization!)).toEqual(authorization)
  })

  it('rejects what it can not read', async () => {
    const garbage = new Uint8Array([0xff, 0xff])
    const known = await encodeGrant(
      contractGrant('contractExecution', MAX_FUNDS, ALLOW_ALL),
    )
    const { value } = known.authorization!
    const { grants } = ContractExecutionAuthorization.fromBinary(value)
    const limit = {
      typeUrl: grants[0]!.limit!.typeUrl,
      value: MaxFundsLimit.toBinary({
        amounts: [{ denom: 'inj', amount: '1.5' }],
      }),
    }

    for (const authorization of [
      { ...known.authorization!, value: garbage },
      {
        ...known.authorization!,
        value: ContractExecutionAuthorization.toBinary({
          grants: [{ ...grants[0]!, limit }],
        }),
      },
    ]) {
      const error = await catchError(() => decode(authorization))

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error).toHaveProperty('cause')
      expect(ListGrantsError.isError(error)).toBe(true)
    }
  })

  it('rejects a grant without an authorization', async () => {
    await expect(decode()).rejects.toThrow(UnexpectedResponseError)
  })

  it('keeps what it does not know', async () => {
    const encoded = {
      typeUrl: '/cosmos.bank.v1beta1.SendAuthorization',
      value: SendAuthorization.toBinary({
        spendLimit: [{ denom: 'inj', amount: '1' }],
        allowList: [],
      }),
    }

    expect(await decode(encoded)).toEqual({ type: 'unknown', ...encoded })
  })

  it.each([
    ['limit', { limit: { typeUrl: '/new.Limit', value: new Uint8Array() } }],
    ['filter', { filter: undefined }],
  ])('keeps a contract grant with an unknown %s', async (_part, overrides) => {
    const known = await encodeGrant(
      contractGrant('contractExecution', MAX_CALLS, ALLOW_ALL),
    )
    const { typeUrl, value } = known.authorization!
    const { grants } = ContractExecutionAuthorization.fromBinary(value)
    const encoded = {
      typeUrl,
      value: ContractExecutionAuthorization.toBinary({
        grants: [...grants, { ...grants[0]!, ...overrides }],
      }),
    }

    expect(await decode(encoded)).toEqual({ type: 'unknown', ...encoded })
  })
})

describe('prepareGrant', () => {
  const prepare = (authorization: AuthorizationInput, expiration?: Date) =>
    prepareGrant(createTestChain().reader, {
      granter: injectiveToEth(GRANTER),
      grantee: injectiveToEth(GRANTEE),
      authorization,
      expiration,
    })

  it('encodes a generic authorization for every way of signing', async () => {
    const msg = await prepare(GENERIC, new Date('2030-01-01T00:00:00.999Z'))
    const { grant: encoded, ...parties } = MsgGrant.fromBinary(msg.value)

    expect(msg.typeUrl).toBe('/cosmos.authz.v1beta1.MsgGrant')
    expect(parties).toEqual({ granter: GRANTER, grantee: GRANTEE })
    expect(encoded!.expiration).toEqual({ seconds: 1893456000n, nanos: 0 })
    expect(
      GenericAuthorization.fromBinary(encoded!.authorization!.value),
    ).toEqual({ msg: MSG_SEND })
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({
        '@type': '/cosmos.authz.v1beta1.MsgGrant',
        granter: GRANTER,
        grantee: GRANTEE,
        grant: {
          authorization: {
            '@type': '/cosmos.authz.v1beta1.GenericAuthorization',
            msg: MSG_SEND,
          },
          expiration: '2030-01-01T00:00:00Z',
        },
      }),
    )
    expect(msg.toAmino!()).toStrictEqual({
      type: 'cosmos-sdk/MsgGrant',
      value: {
        granter: GRANTER,
        grantee: GRANTEE,
        grant: {
          authorization: {
            type: 'cosmos-sdk/GenericAuthorization',
            value: { msg: MSG_SEND },
          },
          expiration: '2030-01-01T00:00:00Z',
        },
      },
    })
    expect(msg).not.toHaveProperty('eip712V1UnsupportedReason')
  })

  it('has a null expiration in proto JSON and none in Amino', async () => {
    const msg = await prepare(GENERIC)

    expect(MsgGrant.fromBinary(msg.value).grant!.expiration).toBeUndefined()
    expect(msg.toProtoJson!()).toMatchObject({ grant: { expiration: null } })
    expect(msg.toAmino!().value.grant).toStrictEqual({
      authorization: {
        type: 'cosmos-sdk/GenericAuthorization',
        value: { msg: MSG_SEND },
      },
    })
  })

  const AMOUNTS = [
    { denom: 'inj', amount: '5' },
    { denom: 'peggy0xabc', amount: '7' },
  ]

  it.each([
    [MAX_CALLS, 'MaxCallsLimit', { remaining: '9' }],
    [MAX_FUNDS, 'MaxFundsLimit', { amounts: AMOUNTS }],
    [
      COMBINED,
      'CombinedLimit',
      { calls_remaining: '9', amounts: [AMOUNTS[0]] },
    ],
  ])('encodes the limit %o', async (limit, name, fields) => {
    const msg = await prepare(
      contractGrant('contractExecutionCompat', limit, KEYS),
    )
    const keys = { keys: ['swap', 'claim'] }

    expect(JSON.stringify(msg.toProtoJson!().grant)).toBe(
      JSON.stringify({
        authorization: {
          '@type': '/injective.wasmx.v1.ContractExecutionCompatAuthorization',
          grants: [
            {
              contract: CONTRACT,
              limit: { '@type': `/cosmwasm.wasm.v1.${name}`, ...fields },
              filter: {
                '@type': '/cosmwasm.wasm.v1.AcceptedMessageKeysFilter',
                ...keys,
              },
            },
          ],
        },
        expiration: null,
      }),
    )
    expect(msg.toAmino!().value.grant).toStrictEqual({
      authorization: {
        type: 'wasmx/ContractExecutionCompatAuthorization',
        value: {
          grants: [
            {
              contract: CONTRACT,
              limit: { type: `wasm/${name}`, value: fields },
              filter: { type: 'wasm/AcceptedMessageKeysFilter', value: keys },
            },
          ],
        },
      },
    })
  })

  it('encodes a contractExecution that allows all messages', async () => {
    const msg = await prepare(
      contractGrant('contractExecution', MAX_CALLS, ALLOW_ALL),
    )

    expect(msg.toProtoJson!()).toMatchObject({
      grant: {
        authorization: {
          '@type': '/cosmwasm.wasm.v1.ContractExecutionAuthorization',
          grants: [
            {
              filter: { '@type': '/cosmwasm.wasm.v1.AllowAllMessagesFilter' },
            },
          ],
        },
      },
    })
    expect(msg.toAmino!()).toMatchObject({
      value: {
        grant: {
          authorization: {
            type: 'wasm/ContractExecutionAuthorization',
            value: {
              grants: [
                { filter: { type: 'wasm/AllowAllMessagesFilter', value: {} } },
              ],
            },
          },
        },
      },
    })
  })

  it('sorts the coins of a limit', async () => {
    const amounts = [...AMOUNTS]
      .reverse()
      .map(({ denom, amount }) => ({ denom, amount: BigInt(amount) }))
    const shuffled = await prepare(
      contractGrant(
        'contractExecutionCompat',
        { type: 'maxFunds', amounts },
        KEYS,
      ),
    )
    const sorted = await prepare(
      contractGrant('contractExecutionCompat', MAX_FUNDS, KEYS),
    )

    expect(shuffled.value).toEqual(sorted.value)
  })

  describe('accepted messages', () => {
    const prepareMessages = (
      messages: readonly (string | Uint8Array | Record<string, unknown>)[],
    ) =>
      prepare(
        contractGrant('contractExecutionCompat', MAX_FUNDS, {
          type: 'acceptedMessages',
          messages,
        }),
      )

    it('writes them inline like the chain, without Amino', async () => {
      const msg = await prepareMessages(['{"claim":{}, "note":"<a>"}'])

      expect(msg.toAmino).toThrow(
        '/cosmwasm.wasm.v1.AcceptedMessagesFilter has no Amino encoding',
      )
      expect(stringifyV2Msgs([msg])).toContain(
        '"filter":{"@type":"/cosmwasm.wasm.v1.AcceptedMessagesFilter",' +
          '"messages":[{"claim":{},"note":"\\u003ca\\u003e"}]}',
      )
    })

    it('keeps the exact bytes, whatever they are given as', async () => {
      const text = '{"b": 1, "a": "2"}'
      const [object, string, bytes, compact] = await Promise.all([
        prepareMessages([{ b: 1, a: 2n }]),
        prepareMessages([text]),
        prepareMessages([new TextEncoder().encode(text)]),
        prepareMessages(['{"b":1,"a":"2"}']),
      ])

      expect(bytes!.value).toEqual(string!.value)
      expect(object!.value).toEqual(compact!.value)
      expect(object!.value).not.toEqual(string!.value)
    })

    it.each(['{"a":10000000000000000000000}', '{"b":1,"1":2}', '{"a":1.0}'])(
      'can only be signed directly when parsing changes it: %s',
      async (message) => {
        const msg = await prepareMessages([message])

        expect(msg.toProtoJson).toThrow(ValidationError)
        expect(msg.toAmino).toThrow(ValidationError)
      },
    )
  })

  it.each([
    [contractGrant('contractExecutionCompat', MAX_CALLS, KEYS), true],
    [contractGrant('contractExecutionCompat', COMBINED, KEYS), true],
    [contractGrant('contractExecutionCompat', MAX_FUNDS, ALLOW_ALL), true],
    [contractGrant('contractExecutionCompat', MAX_FUNDS, MESSAGES), true],
    [contractGrant('contractExecution', MAX_FUNDS, KEYS), true],
    [contractGrant('contractExecutionCompat', MAX_FUNDS, KEYS), false],
  ])('tells whether EIP-712 V1 lacks support: %o', async (input, expected) => {
    const msg = await prepare(input)

    expect(msg.eip712V1UnsupportedReason !== undefined).toBe(expected)
  })

  it('can be signed with EIP-712 V1 like the chain does', async () => {
    const msg = await prepare(
      contractGrant('contractExecutionCompat', MAX_FUNDS, KEYS),
      EXPIRATION,
    )
    const typedData = buildEip712V1TypedData({
      msgs: [msg],
      sequence: 2n,
      accountNumber: 1n,
      timeoutHeight: 9n,
      typedDataChainId: 1,
      chainId: 'injective-1',
      fee: { gas: 100n, amount: [{ denom: 'inj', amount: '1' }] },
    })

    expect(Buffer.from(hashTypedData(typedData)).toString('hex')).toBe(
      'd4b953d1864228bea01feedfb4dccb9fe0f4c02567141947fa2294556fbf6a0c',
    )
  })

  const withGrant = (overrides: object) => ({
    type: 'contractExecutionCompat',
    grants: [
      { contract: CONTRACT, limit: MAX_CALLS, filter: KEYS, ...overrides },
    ],
  })
  const withAmounts = (...amounts: object[]) =>
    withGrant({ limit: { type: 'maxFunds', amounts } })
  const withFilter = (type: string, field: string, values: unknown[]) =>
    withGrant({ filter: { type, [field]: values } })

  it.each([
    [
      { type: 'generic', msgTypeUrl: '/cosmos.authz.v1beta1.MsgGrant' },
      'msgTypeUrl',
    ],
    [
      { type: 'generic', msgTypeUrl: '/cosmos.authz.v1beta1.MsgExec' },
      'msgTypeUrl',
    ],
    [{ type: 'generic', msgTypeUrl: 'cosmos.bank' }, 'msgTypeUrl'],
    [{ type: 'unknown' }, 'type'],
    [{ type: 'contractExecution', grants: [] }, 'grants'],
    [withGrant({ contract: 'nope' }), 'grants.0.contract'],
    [
      withGrant({ limit: { type: 'maxCalls', remaining: 0n } }),
      'grants.0.limit.remaining',
    ],
    [
      withGrant({ limit: { type: 'maxCalls', remaining: 2n ** 64n } }),
      'grants.0.limit.remaining',
    ],
    [
      withGrant({ limit: { ...COMBINED, callsRemaining: 0n } }),
      'grants.0.limit.callsRemaining',
    ],
    [withAmounts(), 'grants.0.limit.amounts'],
    [
      withAmounts({ denom: 'inj', amount: 0n }),
      'grants.0.limit.amounts.0.amount',
    ],
    [
      withAmounts({ denom: 'inj', amount: 1n }, { denom: 'inj', amount: 2n }),
      'grants.0.limit.amounts',
    ],
    [withFilter('acceptedKeys', 'keys', []), 'grants.0.filter.keys'],
    [withFilter('acceptedKeys', 'keys', [' a']), 'grants.0.filter.keys.0'],
    [withFilter('acceptedKeys', 'keys', ['a', 'a']), 'grants.0.filter.keys'],
    [
      withFilter('acceptedMessages', 'messages', []),
      'grants.0.filter.messages',
    ],
    [
      withFilter('acceptedMessages', 'messages', ['swap']),
      'grants.0.filter.messages.0',
    ],
    [
      withFilter('acceptedMessages', 'messages', [new Uint8Array([255])]),
      'grants.0.filter.messages.0',
    ],
    [
      withFilter('acceptedMessages', 'messages', [{ a: 1 }, '{"a":1}']),
      'grants.0.filter.messages',
    ],
  ])('rejects %o', async (authorization, path) => {
    const error = await catchError(() =>
      prepare(authorization as AuthorizationInput),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: `authorization.${path}` }] })
  })

  it('needs either a granter or a signer, who can not authorize itself', async () => {
    const toItself = await catchError(() =>
      prepareGrant(createTestChain().connect(), {
        grantee: SENDER,
        authorization: GENERIC,
      }),
    )
    const withoutSigner = await catchError(() =>
      prepareGrant(createTestChain().reader, {
        grantee: GRANTEE,
        authorization: GENERIC,
      }),
    )

    expect(toItself).toMatchObject({ issues: [{ path: 'grantee' }] })
    expect(withoutSigner).toMatchObject({ issues: [{ path: 'granter' }] })
  })
})

describe('prepareRevoke', () => {
  it('encodes the message for every way of signing', async () => {
    const msg = await prepareRevoke(createTestChain().reader, {
      granter: injectiveToEth(GRANTER),
      grantee: GRANTEE,
      msgTypeUrl: MSG_SEND,
    })
    const json = {
      granter: GRANTER,
      grantee: GRANTEE,
      msg_type_url: MSG_SEND,
    }

    expect(MsgRevoke.fromBinary(msg.value)).toEqual({
      granter: GRANTER,
      grantee: GRANTEE,
      msgTypeUrl: MSG_SEND,
    })
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': '/cosmos.authz.v1beta1.MsgRevoke', ...json }),
    )
    expect(msg.toAmino!()).toEqual({
      type: 'cosmos-sdk/MsgRevoke',
      value: json,
    })
  })
})

describe('prepareExec', () => {
  const { reader } = createTestChain()

  it('nests every message, for every way of signing', async () => {
    const first = sendFrom(GRANTER)
    const second = sendFrom(CONTRACT)
    const msg = await prepareExec(reader, {
      grantee: injectiveToEth(GRANTEE),
      msgs: [first, second],
    })
    const decoded = MsgExec.fromBinary(msg.value)

    expect(decoded.grantee).toBe(GRANTEE)
    expect(decoded.msgs).toEqual(
      [first, second].map(({ typeUrl, value }) => ({ typeUrl, value })),
    )
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({
        '@type': '/cosmos.authz.v1beta1.MsgExec',
        grantee: GRANTEE,
        msgs: [first.toProtoJson!(), second.toProtoJson!()],
      }),
    )
    expect(msg.toAmino!()).toEqual({
      type: 'cosmos-sdk/MsgExec',
      value: { grantee: GRANTEE, msgs: [first.toAmino!(), second.toAmino!()] },
    })
    expect(msg).not.toHaveProperty('eip712V1UnsupportedReason')
  })

  it('only has the encodings that every message has', async () => {
    const send = sendFrom(GRANTER)
    const { toAmino: _toAmino, ...withoutAmino } = send
    const { toProtoJson: _toProtoJson, ...withoutProtoJson } = send
    const prepare = (msg: EncodedMsg) =>
      prepareExec(reader, { grantee: GRANTEE, msgs: [send, msg] })

    expect((await prepare(withoutAmino)).toAmino).toThrow(
      `${send.typeUrl} has no Amino encoding`,
    )
    expect((await prepare(withoutAmino)).toProtoJson).not.toThrow()
    expect((await prepare(withoutProtoJson)).toProtoJson).toThrow(
      `${send.typeUrl} has no proto JSON encoding`,
    )
  })

  it('passes on why EIP-712 V1 does not support a message', async () => {
    const send = sendFrom(GRANTER)
    const eip712V1UnsupportedReason = 'it has integer fields'
    const msg = await prepareExec(reader, {
      grantee: GRANTEE,
      msgs: [send, { ...send, eip712V1UnsupportedReason }],
    })

    expect(msg.eip712V1UnsupportedReason).toBe(
      `${send.typeUrl}: ${eip712V1UnsupportedReason}`,
    )
  })
})

describe('messages of sdk-ts', () => {
  const inner = sendFrom(GRANTER)
  const sdkMsg: SdkMsgLike = {
    toBinary: () => inner.value,
    toAmino: () => ({ type: 'a', value: { price: '1.5' } }),
    toEip712: () => ({ type: 'a', value: { price: '15' } }),
    toEip712V2: () => ({ price: '1.50' }),
    toDirectSign: () => ({ type: MSG_SEND, message: {} }),
  }

  it('are nested by prepareExec with every encoding', async () => {
    const msg = await prepareExec(createTestChain().reader, {
      msgs: sdkMsg,
      grantee: GRANTEE,
    })

    expect(MsgExec.fromBinary(msg.value).msgs).toEqual([toProtoAny(inner)])
    expect(msg.toProtoJson!().msgs).toEqual([
      { '@type': MSG_SEND, price: '1.50' },
    ])
    expect(msg.toAmino!().value.msgs).toEqual([sdkMsg.toAmino!()])
    expect(msg.toEip712!().value.msgs).toEqual([sdkMsg.toEip712!()])
  })

  it('are sent by exec, along with encoded ones', async () => {
    const chain = createTestChain()
    const scope = chain.signingClient.extend(authz()).authz

    await scope.exec({ msgs: [sdkMsg, inner] }, FIXED_TX)

    const [msg] = chain.accepted[0]!.body.messages

    expect(MsgExec.fromBinary(msg!.value).msgs).toEqual([
      toProtoAny(inner),
      toProtoAny(inner),
    ])
  })

  it('keep the V1 types of their fields when nested', async () => {
    const typed: EncodedMsg = {
      ...inner,
      eip712V1FieldTypes: { height: 'int64' },
      toAmino: () => ({ type: 'a', value: { height: '1' } }),
    }
    const msg = await prepareExec(createTestChain().reader, {
      msgs: typed,
      grantee: GRANTEE,
    })

    expect(msg.toEip712Types!().TypeMsgsValue).toEqual([
      { name: 'height', type: 'int64' },
    ])
  })
})

describe('writes', () => {
  const unusable: Signer = {
    type: 'digest',
    getAccount: () => expect.unreachable(),
    signDigest: () => expect.unreachable(),
  }

  it('send as the signer, with the given options', async () => {
    const chain = createTestChain()
    const scope = chain.signingClient.extend(authz()).authz
    const options = { ...FIXED_TX, confirm: 'broadcast' } as const
    const authorized = { grantee: GRANTEE, authorization: GENERIC }
    const revoked = { grantee: GRANTEE, msgTypeUrl: MSG_SEND }
    const msgs = sendFrom(GRANTER)
    const handles = [
      await scope.grant(authorized, options),
      await scope.revoke(revoked, options),
      await scope.exec({ msgs }, options),
    ]

    expect(chain.methods()).not.toContain('Simulate')
    expect(chain.methods()).not.toContain('GetTx')
    expect(chain.accepted.map(({ hash }) => hash)).toEqual(
      handles.map(({ txHash }) => txHash),
    )
    expect(chain.accepted.map(({ body }) => body.messages)).toEqual([
      [
        toProtoAny(
          await scope.prepareGrant({ ...authorized, granter: SENDER }),
        ),
      ],
      [toProtoAny(await scope.prepareRevoke({ ...revoked, granter: SENDER }))],
      [toProtoAny(await scope.prepareExec({ msgs, grantee: SENDER }))],
    ])
  })

  it.each([
    ['granter', { granter: GRANTER }, {}],
    ['grantee', { grantee: 'nope' }, {}],
    ['confirm', {}, { confirm: 'later' }],
  ])('rejects an invalid %s before anything else', async (path, bad, opts) => {
    const { calls, connect } = createTestChain()
    const parties = { grantee: GRANTEE, ...bad }
    const grantError = await catchError(() =>
      grant(
        connect(unusable),
        { ...parties, authorization: GENERIC },
        opts as object,
      ),
    )
    const revokeError = await catchError(() =>
      revoke(
        connect(unusable),
        { ...parties, msgTypeUrl: MSG_SEND },
        opts as object,
      ),
    )

    expect(grantError).toMatchObject({ issues: [{ path }] })
    expect(revokeError).toMatchObject({ issues: [{ path }] })
    expect(GrantAuthorizationError.isError(grantError)).toBe(true)
    expect(RevokeAuthorizationError.isError(revokeError)).toBe(true)
    expect(calls).toEqual([])
  })

  it('rejects another grantee and no messages when executing', async () => {
    const { calls, connect } = createTestChain()
    const request = { msgs: sendFrom(GRANTER), grantee: GRANTEE }
    const errors = [
      await catchError(() => exec(connect(unusable), request)),
      await catchError(() => exec(connect(unusable), { msgs: [] })),
    ]

    expect(errors).toMatchObject([
      { issues: [{ path: 'grantee' }] },
      { issues: [{ path: 'msgs' }] },
    ])
    expect(errors.every((error) => ExecError.isError(error))).toBe(true)
    expect(calls).toEqual([])
  })
})

describe('authz', () => {
  it('can prepare but not send without a signer', async () => {
    const scope = createTestChain().client.extend(authz())
    const msg = await scope.authz.prepareRevoke({
      granter: GRANTER,
      grantee: GRANTEE,
      msgTypeUrl: MSG_SEND,
    })

    expect(msg.typeUrl).toBe('/cosmos.authz.v1beta1.MsgRevoke')
    expect(scope.authz).not.toHaveProperty('grant')
  })
})
