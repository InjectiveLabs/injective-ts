import { vi, it, expect, describe, afterEach } from 'vitest'
import { MsgGrant } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import {
  mainnet,
  ValidationError,
  createBaseClient,
  GrpcTransportError,
} from '@injectivelabs/client'
import {
  rfq,
  prepareRevoke,
  PrepareRevokeError,
  RfqSetupRequiredError,
} from '@injectivelabs/client/rfq'
import { catchError } from '../actions/testing.js'
import {
  fail,
  MAKER,
  RELAYER,
  SIG_AUTH,
  createWorld,
  RFQ_CONTRACT,
} from './testing.js'
import {
  PRIMARY,
  MSG_GRANT,
  MSG_REVOKE,
  toTypeUrls,
  EXECUTE_COMPAT,
} from '../client/fakeNode.js'
import type { EncodedMsg } from '@injectivelabs/client'

const DAY = 24 * 3_600_000
const SESSION = MAKER

afterEach(() => {
  vi.useRealTimers()
})

describe('the setup of an account', () => {
  it('grants what is missing in one transaction, and is ready then', async () => {
    const { last, client, reader, readContractCalls } = createWorld()
    const request = {
      trader: PRIMARY,
      sessionAddress: SESSION,
      features: ['trade', 'tpSl', 'signedTrade', 'orderbookFallback'],
    } as const
    const before = await reader.rfq.fetchSetup(request)

    expect(before.isReady).toBe(false)
    expect(before).not.toHaveProperty('expiresAt')
    expect(before.missing).toEqual([
      ...[
        '/cosmos.bank.v1beta1.MsgSend',
        '/injective.exchange.v2.MsgPrivilegedExecuteContract',
        '/injective.exchange.v2.MsgBatchUpdateOrders',
      ].map((msgTypeUrl) => ({
        msgTypeUrl,
        type: 'grant',
        reason: 'missing',
        grantee: RFQ_CONTRACT,
      })),
      ...(['tpSl', 'signedTrade'] as const).map((feature) => ({
        feature,
        delegate: SESSION,
        reason: 'missing',
        type: 'delegation',
      })),
    ])

    await client.tx.send(await client.rfq.prepareSetup(request))

    const grants = last()
      .msgs.filter(({ typeUrl }) => typeUrl === MSG_GRANT)
      .map(({ value }) => MsgGrant.fromBinary(value))

    expect(grants.map(({ granter, grantee }) => [granter, grantee])).toEqual(
      Array(3).fill([PRIMARY, RFQ_CONTRACT]),
    )
    expect(
      GenericAuthorization.fromBinary(grants[1]!.grant!.authorization!.value),
    ).toEqual({ msg: '/injective.exchange.v2.MsgPrivilegedExecuteContract' })
    expect(readContractCalls()).toEqual(
      [2, 4].map((action) => ({
        contract: SIG_AUTH,
        msg: {
          authorize: {
            delegate: SESSION,
            expires_at: expect.stringMatching(/^\d{19}$/),
            scope: { action_id: action, consumer: RFQ_CONTRACT },
          },
        },
      })),
    )

    const after = await reader.rfq.fetchSetup(request)
    const days = (after.expiresAt!.getTime() - Date.now()) / DAY

    expect(after).toMatchObject({ isReady: true, missing: [] })
    expect(Math.round(days)).toBe(90)
    expect(await client.rfq.prepareSetup(request)).toEqual([])
  })

  it('is still ready while it asks to renew what ends soon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })

    const world = createWorld()
    const features = ['trade', 'tpSl'] as const
    const { client, sessionAddress } = await world.connectSession({ features })
    const request = { features, sessionAddress }

    vi.setSystemTime(Date.now() + 61 * DAY)

    const setup = await client.rfq.fetchSetup({ ...request, trader: PRIMARY })

    expect(setup.isReady).toBe(true)
    expect(setup.missing.map(({ reason }) => reason)).toEqual(
      Array(3).fill('expiring'),
    )
    expect(await client.rfq.prepareSetup(request)).toHaveLength(3)
    expect(
      await client.rfq.prepareSetup({ ...request, renewThresholdSeconds: 0n }),
    ).toEqual([])

    vi.setSystemTime(Date.now() + 30 * DAY)

    const ended = await client.rfq.fetchSetup({ ...request, trader: PRIMARY })

    expect(ended.isReady).toBe(false)
  })

  it('lets the session prove whose stream it is only when asked for', async () => {
    const { client, reader, readContractCalls } = createWorld()
    const request = {
      trader: PRIMARY,
      sessionAddress: SESSION,
      features: ['streamAuth'],
    } as const

    expect(await reader.rfq.fetchSetup(request)).toEqual({
      isReady: false,
      missing: [
        {
          type: 'delegation',
          reason: 'missing',
          delegate: SESSION,
          feature: 'streamAuth',
        },
      ],
    })

    await client.tx.send(await client.rfq.prepareSetup(request))

    expect(readContractCalls()).toMatchObject([
      {
        contract: SIG_AUTH,
        msg: {
          authorize: { scope: { action_id: 3, consumer: RFQ_CONTRACT } },
        },
      },
    ])
    expect((await reader.rfq.fetchSetup(request)).isReady).toBe(true)
  })

  it('leaves out delegations without a session', async () => {
    const { reader } = createWorld()
    const { missing } = await reader.rfq.fetchSetup({
      trader: PRIMARY,
      features: ['tpSl', 'otherSubaccounts'],
    })

    expect(
      missing.map((item) => (item.type === 'grant' ? item.msgTypeUrl : item)),
    ).toEqual([
      '/cosmos.bank.v1beta1.MsgSend',
      '/injective.exchange.v2.MsgPrivilegedExecuteContract',
      '/injective.exchange.v2.MsgWithdraw',
    ])
  })

  it.each([
    { features: [] },
    { features: ['unknown'] },
    { features: ['trade'], sessionAddress: 'invalid' },
  ])('rejects %o', async (request) => {
    const { reader } = createWorld()

    await expect(
      reader.rfq.fetchSetup({ trader: PRIMARY, ...(request as any) }),
    ).rejects.toThrow(ValidationError)
  })
})

describe('revoking what a session may sign', () => {
  const ALL = ['tpSl', 'streamAuth', 'signedTrade'] as const
  const revokeOf = (action: number, delegate: string) => ({
    revoke: {
      delegate,
      scope: { action_id: action, consumer: RFQ_CONTRACT },
    },
  })
  const decode = (msgs: readonly EncodedMsg[]) =>
    msgs.map(({ value }) => {
      const { msg, ...call } = MsgExecuteContractCompat.fromBinary(value)

      return { ...call, msg: JSON.parse(msg) }
    })
  const failLookup = fail(3, 'no such contract')

  it('ends each live delegation of the session once, and nothing else', async () => {
    const { reader, delegations } = createWorld()
    const request = { trader: PRIMARY, sessionAddress: SESSION }

    expect(await reader.rfq.prepareRevoke(request)).toEqual([])

    delegations.set(`${SESSION} 2`, null)
    delegations.set(`${SESSION} 4`, `${Date.now() + DAY}000000`)
    delegations.set(`${RELAYER} 3`, null)

    const expected = [2, 4].map((action) => ({
      funds: '0',
      sender: PRIMARY,
      contract: SIG_AUTH,
      msg: revokeOf(action, SESSION),
    }))

    expect(decode(await reader.rfq.prepareRevoke(request))).toEqual(expected)
    expect(
      await reader.rfq.prepareRevoke({ ...request, trader: MAKER }),
    ).toEqual([])
  })

  it('takes another registry', async () => {
    const contracts = { 'injective-888': { sigAuth: MAKER } }
    const { reader } = createWorld({
      handlers: {
        SmartContractState: ({ address }) => ({
          data: Buffer.from(
            JSON.stringify({ expires_at: null, active: address === MAKER }),
          ),
        }),
      },
    })
    const request = { trader: PRIMARY, sessionAddress: SESSION }

    expect(await prepareRevoke(reader, request)).toEqual([])
    expect(
      decode(await prepareRevoke(reader, request, { config: { contracts } })),
    ).toMatchObject(Array(3).fill({ contract: MAKER }))
  })

  it.each([{}, { sessionAddress: 'invalid' }, { sessionAddress: SESSION }])(
    'rejects %o without a signer',
    async (request) => {
      const { calls, reader } = createWorld()

      await expect(reader.rfq.prepareRevoke(request as any)).rejects.toThrow(
        ValidationError,
      )
      expect(calls).toEqual([])
    },
  )

  it('goes in one transaction with the grants of the session', async () => {
    const world = createWorld()
    const { client, sessionAddress } = await world.connectSession({
      features: ALL,
    })
    const revoke = () =>
      client.autosign.revoke(undefined, {
        msgs: (session) => client.rfq.prepareRevoke(session),
      })
    const sent = world.accepted.length

    await revoke()
    world.runContracts()

    expect(world.accepted).toHaveLength(sent + 1)
    expect(world.last().signedBy).toBe(PRIMARY)
    expect(toTypeUrls(world.last().msgs)).toEqual([
      MSG_REVOKE,
      ...Array(3).fill(EXECUTE_COMPAT),
    ])
    expect(world.readContractCalls().slice(-3)).toEqual(
      [2, 3, 4].map((action) => ({
        contract: SIG_AUTH,
        msg: revokeOf(action, sessionAddress),
      })),
    )
    expect(world.delegations.size).toBe(0)
    expect(await revoke()).toBeUndefined()
    expect(world.accepted).toHaveLength(sent + 1)
  })

  it('works without the key, and when no grant is left', async () => {
    const world = createWorld()
    const { client, sessionAddress } = await world.connectSession()
    const msgs = (session: { readonly sessionAddress: string }) =>
      client.rfq.prepareRevoke(session)

    await client.autosign.revoke()
    await client.autosign.clearLocalKey()
    await client.autosign.revoke({ sessionAddress }, { msgs })
    world.runContracts()

    expect(toTypeUrls(world.last().msgs)).toEqual([
      EXECUTE_COMPAT,
      EXECUTE_COMPAT,
    ])
    expect(world.last().signedBy).toBe(PRIMARY)
    expect(world.delegations.size).toBe(0)
  })

  it('sends nothing when the lookup fails', async () => {
    let isFailing = false
    const world: ReturnType<typeof createWorld> = createWorld({
      handlers: {
        SmartContractState: (request) =>
          isFailing
            ? failLookup(request)
            : { data: Buffer.from('{"active":false,"expires_at":null}') },
      },
    })
    const { client } = await world.connectSession()
    const sent = world.accepted.length

    isFailing = true

    const error = await catchError(() =>
      client.autosign.revoke(undefined, {
        msgs: ({ sessionAddress }) =>
          client.rfq.prepareRevoke({ sessionAddress }),
      }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(PrepareRevokeError.isError(error)).toBe(true)
    expect(world.accepted).toHaveLength(sent)
  })
})

describe('the configuration', () => {
  it('needs contracts and endpoints on a chain that it does not know', async () => {
    const network = { ...mainnet, chainId: 'fork-1' }
    const setup = { trader: PRIMARY, features: ['trade'] } as const
    const client = createBaseClient({ network }).extend(rfq())

    await expect(client.rfq.fetchSetup(setup)).rejects.toThrow(
      /"rfq" contract of the chain "fork-1"/,
    )
    await expect(
      client.rfq.listTpSl({ trader: PRIMARY }).firstPage(),
    ).rejects.toThrow(/"service" endpoint of the chain "fork-1"/)
  })

  it('takes other contracts', async () => {
    const { reader } = createWorld({
      config: { contracts: { 'injective-888': { rfq: MAKER } } },
    })
    const { missing } = await reader.rfq.fetchSetup({
      trader: PRIMARY,
      features: ['otherSubaccounts'],
    })

    expect(missing).toMatchObject([{ grantee: MAKER }])
    expect(() => rfq({ contracts: { a: { rfq: 'invalid' } } })).toThrow(
      ValidationError,
    )
    expect(() => rfq({ endpoints: { a: { gateway: 'invalid' } } })).toThrow(
      ValidationError,
    )
  })
})

describe('the error of a missing setup', () => {
  it('has what `prepareSetup` takes care of', async () => {
    const { client } = createWorld()
    const error = await client.rfq
      .setTpSl({
        marketId: `0x${'9b'.repeat(32)}`,
        positionDirection: 'long',
        quantity: '10',
        stopLoss: {
          triggerPrice: '20',
          worstPrice: '18',
          minFillQuantity: '1',
        },
      })
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(RfqSetupRequiredError)
    expect(error).toMatchObject({
      missing: [{ type: 'grant' }, { type: 'grant' }],
    })
  })
})
