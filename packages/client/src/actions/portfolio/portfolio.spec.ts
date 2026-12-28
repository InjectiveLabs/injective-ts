import { RpcError } from '@protobuf-ts/runtime-rpc'
import { it, vi, expect, describe, afterEach, beforeEach } from 'vitest'
import {
  MsgDeposit,
  MsgWithdraw,
  MsgExternalTransfer,
  MsgSubaccountTransfer,
} from '@injectivelabs/core-proto-ts-v2/generated/injective/exchange/v2/tx_pb'
import { deposit } from './deposit.js'
import { withdraw } from './withdraw.js'
import { portfolio } from './decorator.js'
import { fetchPortfolio } from './fetchPortfolio.js'
import { prepareDeposit } from './prepareDeposit.js'
import { prepareWithdraw } from './prepareWithdraw.js'
import { fetchSubaccounts } from './fetchSubaccounts.js'
import { injectiveToEth } from '../../encoding/address.js'
import { subscribePortfolio } from './subscribePortfolio.js'
import { getSubaccountId } from '../../encoding/subaccount.js'
import { transferToSubaccount } from './transferToSubaccount.js'
import { take, createStreamingChain } from '../trading/testing.js'
import { fetchSubaccountBalances } from './fetchSubaccountBalances.js'
import { transferBetweenSubaccounts } from './transferBetweenSubaccounts.js'
import { prepareTransferToSubaccount } from './prepareTransferToSubaccount.js'
import { prepareTransferBetweenSubaccounts } from './prepareTransferBetweenSubaccounts.js'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  StreamError,
  ValidationError,
  GrpcTransportError,
  HttpTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SigningClientContext } from '../../types/index.js'
import type { SubscribePortfolioRequest } from './subscribePortfolio.js'

const MARKET_ID = `0x${'a1'.repeat(32)}`
const OTHER = 'inj1cml96vmptgw99syqrrz8az79xer2pcgp0a885r'
const { address: SENDER } = await signer.getAccount()
const DEFAULT_SUBACCOUNT = getSubaccountId(SENDER, 0)
const FIRST = getSubaccountId(SENDER, 1)
const SECOND = getSubaccountId(SENDER, 2)
const FOREIGN = getSubaccountId(OTHER, 1)
const FOREIGN_DEFAULT = getSubaccountId(OTHER, 0)
const COIN = { denom: 'inj', amount: '1.5' }
const ENCODED_COIN = { denom: 'inj', amount: '1500000000000000000' }
const FUNDS = { ...COIN, subaccountId: FIRST }
const TRANSFER = {
  ...COIN,
  sourceSubaccountId: FIRST,
  destinationSubaccountId: SECOND,
}

describe('fetchPortfolio', () => {
  const position = {
    ticker: 'INJ/USDT PERP',
    marketId: MARKET_ID,
    subaccountId: FIRST,
    direction: 'short',
    quantity: '3.50',
    entryPrice: '25500000',
    margin: '10000000.5',
    liquidationPrice: '30000000',
    markPrice: '24.75',
    updatedAt: 1_700_000_000n,
  }
  const AccountPortfolio = () => ({
    portfolio: {
      bankBalances: [{ denom: 'inj', amount: '12' }],
      subaccounts: [
        {
          subaccountId: FIRST,
          denom: 'usdt',
          deposit: { totalBalance: '7.10', availableBalance: '0.065' },
        },
        { subaccountId: SECOND, denom: 'usdt' },
      ],
      positionsWithUpnl: [{ position, unrealizedPnl: '-2.25' }],
    },
  })

  it.each([
    ['inj1', SENDER],
    ['0x', injectiveToEth(SENDER)],
  ])('takes an %s address', async (_prefix, address) => {
    const { calls, reader } = createTestChain({ AccountPortfolio })
    const result = await fetchPortfolio(reader, { address })

    expect(calls[0]!.request).toEqual({ accountAddress: SENDER })
    expect(result).toEqual({
      address: SENDER,
      bankBalances: [{ denom: 'inj', amount: 12n }],
      subaccountBalances: [
        {
          subaccountId: FIRST,
          denom: 'usdt',
          deposit: { totalBalance: '7.1', availableBalance: '0.065' },
        },
        {
          subaccountId: SECOND,
          denom: 'usdt',
          deposit: { totalBalance: '0', availableBalance: '0' },
        },
      ],
      positions: [
        {
          ticker: 'INJ/USDT PERP',
          marketId: MARKET_ID,
          subaccountId: FIRST,
          direction: 'short',
          quantity: '3.5',
          markPrice: '24.75',
          unrealizedPnl: '-2.25',
          chainEntryPrice: '25500000',
          chainMargin: '10000000.5',
          chainLiquidationPrice: '30000000',
          updatedAt: 1_700_000_000_000,
        },
      ],
    })
  })

  it('is empty for an account without anything', async () => {
    const { reader } = createTestChain({ AccountPortfolio: () => ({}) })

    expect(await fetchPortfolio(reader, { address: SENDER })).toEqual({
      address: SENDER,
      positions: [],
      subaccountBalances: [],
      bankBalances: [],
    })
  })

  it('is empty for an account that the server does not know', async () => {
    const { reader } = createTestChain({
      AccountPortfolio: () => {
        throw new RpcError('account address not found', 'UNKNOWN')
      },
    })

    expect(await fetchPortfolio(reader, { address: SENDER })).toEqual({
      address: SENDER,
      positions: [],
      subaccountBalances: [],
      bankBalances: [],
    })
  })

  it.each([
    ['another message', new RpcError('database is down', 'UNKNOWN')],
    ['another code', new RpcError('account address not found', 'INTERNAL')],
    [
      'an HTTP status',
      Object.assign(new RpcError('account address not found', 'UNKNOWN'), {
        cause: new HttpTransportError('HTTP 500', { status: 500 }),
      }),
    ],
  ])('fails for an error with %s', async (_name, rpcError) => {
    const { reader } = createTestChain({
      AccountPortfolio: () => {
        throw rpcError
      },
    })
    const error = await catchError(() =>
      fetchPortfolio(reader, { address: SENDER }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: rpcError.code })
  })

  it('does not pass on what it can not decode', async () => {
    const { reader } = createTestChain({
      AccountPortfolio: () => ({
        portfolio: {
          positionsWithUpnl: [{ position: { ...position, quantity: 'many' } }],
        },
      }),
    })
    const error = await catchError(() =>
      fetchPortfolio(reader, { address: SENDER }),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
  })
})

describe('subaccounts', () => {
  it('lists the ids of an account', async () => {
    const { calls, reader } = createTestChain({
      SubaccountsList: () => ({
        subaccounts: [DEFAULT_SUBACCOUNT, FIRST],
      }),
    })
    const address = injectiveToEth(SENDER)

    expect(await fetchSubaccounts(reader, { address })).toEqual([
      DEFAULT_SUBACCOUNT,
      FIRST,
    ])
    expect(calls[0]!.request).toEqual({ accountAddress: SENDER })
  })

  it.each([
    [undefined, []],
    ['usdt', ['usdt']],
  ])('fetches fractional balances of denom %s', async (denom, denoms) => {
    const { calls, reader } = createTestChain({
      SubaccountBalancesList: () => ({
        balances: [
          {
            subaccountId: FIRST,
            denom: 'usdt',
            deposit: { totalBalance: '0.065', availableBalance: '0.0' },
          },
        ],
      }),
    })

    expect(
      await fetchSubaccountBalances(reader, { denom, subaccountId: FIRST }),
    ).toEqual([
      {
        subaccountId: FIRST,
        denom: 'usdt',
        deposit: { totalBalance: '0.065', availableBalance: '0' },
      },
    ])
    expect(calls[0]!.request).toEqual({ denoms, subaccountId: FIRST })
  })
})

describe('writes', () => {
  it.each([
    [
      'MsgDeposit',
      MsgDeposit,
      (context: SigningClientContext) => deposit(context, FUNDS, FIXED_TX),
      { subaccountId: FIRST },
    ],
    [
      'MsgWithdraw',
      MsgWithdraw,
      (context: SigningClientContext) => withdraw(context, FUNDS, FIXED_TX),
      { subaccountId: FIRST },
    ],
    [
      'MsgSubaccountTransfer',
      MsgSubaccountTransfer,
      (context: SigningClientContext) =>
        transferBetweenSubaccounts(context, TRANSFER, FIXED_TX),
      { sourceSubaccountId: FIRST, destinationSubaccountId: SECOND },
    ],
    [
      'MsgExternalTransfer',
      MsgExternalTransfer,
      (context: SigningClientContext) =>
        transferToSubaccount(
          context,
          { ...TRANSFER, destinationSubaccountId: FOREIGN },
          FIXED_TX,
        ),
      { sourceSubaccountId: FIRST, destinationSubaccountId: FOREIGN },
    ],
  ])('sends a %s', async (name, type, run, fields) => {
    const chain = createTestChain()
    const receipt = await run(chain.connect())
    const [msg] = chain.accepted[0]!.body.messages

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect(chain.accepted).toHaveLength(1)
    expect(msg!.typeUrl).toBe(`/injective.exchange.v2.${name}`)
    expect(type.fromBinary(msg!.value)).toEqual({
      sender: SENDER,
      amount: ENCODED_COIN,
      ...fields,
    })
  })

  it('resolves with a handle once accepted', async () => {
    const chain = createTestChain()
    const handle = await deposit(chain.connect(), FUNDS, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(await handle.waitForInclusion()).toMatchObject({
      height: BLOCK_HEIGHT,
      txHash: handle.txHash,
    })
  })

  type Funds = typeof FUNDS & typeof TRANSFER

  type Run = (context: SigningClientContext, request: Funds) => Promise<unknown>

  const FROM_DEFAULT = { ...TRANSFER, sourceSubaccountId: DEFAULT_SUBACCOUNT }
  const TO_DEFAULT = {
    ...TRANSFER,
    destinationSubaccountId: DEFAULT_SUBACCOUNT,
  }
  const DEFAULT_FUNDS = { ...COIN, subaccountId: DEFAULT_SUBACCOUNT }

  it.each<[string, Run, object, string]>([
    ['deposit', deposit, DEFAULT_FUNDS, 'subaccountId'],
    ['withdraw', withdraw, DEFAULT_FUNDS, 'subaccountId'],
    [
      'transferBetweenSubaccounts',
      transferBetweenSubaccounts,
      FROM_DEFAULT,
      'sourceSubaccountId',
    ],
    [
      'transferBetweenSubaccounts',
      transferBetweenSubaccounts,
      TO_DEFAULT,
      'destinationSubaccountId',
    ],
    [
      'transferToSubaccount',
      transferToSubaccount,
      FROM_DEFAULT,
      'sourceSubaccountId',
    ],
    ['prepareDeposit', prepareDeposit, DEFAULT_FUNDS, 'subaccountId'],
    ['prepareWithdraw', prepareWithdraw, DEFAULT_FUNDS, 'subaccountId'],
    [
      'prepareTransferBetweenSubaccounts',
      prepareTransferBetweenSubaccounts,
      FROM_DEFAULT,
      'sourceSubaccountId',
    ],
    [
      'prepareTransferToSubaccount',
      prepareTransferToSubaccount,
      FROM_DEFAULT,
      'sourceSubaccountId',
    ],
  ])('%s rejects subaccount 0', async (_name, run, request, path) => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() => run(connect(), request as Funds))

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })

  it.each([FOREIGN, FOREIGN_DEFAULT])(
    'can transfer to %s of someone else',
    async (destinationSubaccountId) => {
      const msg = await prepareTransferToSubaccount(createTestChain().reader, {
        ...TRANSFER,
        sender: SENDER,
        destinationSubaccountId,
      })

      expect(MsgExternalTransfer.fromBinary(msg.value)).toMatchObject({
        destinationSubaccountId,
      })
    },
  )

  it.each([
    [prepareDeposit, { subaccountId: FOREIGN }, 'subaccountId'],
    [prepareWithdraw, { subaccountId: FOREIGN }, 'subaccountId'],
    [prepareDeposit, { amount: '0' }, 'amount'],
    [
      prepareTransferBetweenSubaccounts,
      { sourceSubaccountId: FOREIGN },
      'sourceSubaccountId',
    ],
    [
      prepareTransferBetweenSubaccounts,
      { destinationSubaccountId: FOREIGN },
      'destinationSubaccountId',
    ],
    [
      prepareTransferBetweenSubaccounts,
      { destinationSubaccountId: FIRST },
      'destinationSubaccountId',
    ],
    [
      prepareTransferToSubaccount,
      { sourceSubaccountId: FOREIGN },
      'sourceSubaccountId',
    ],
  ])('%o rejects %o', async (prepare, fields, path) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      prepare(reader, {
        ...FUNDS,
        ...TRANSFER,
        sender: SENDER,
        ...(fields as object),
      }),
    )

    expect(error).toMatchObject({ issues: [{ path }] })
    expect(calls).toEqual([])
  })
})

describe('subscribePortfolio', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('yields the bank balance and skips unknown types', async () => {
    const chain = createStreamingChain({}, [
      ({ send }) =>
        send(
          { type: 'new_kind', denom: 'inj', amount: '5' },
          {
            type: 'bank',
            denom: 'inj',
            amount: '5',
            timestamp: 1_700_000_000n,
          },
        ),
    ])
    const updates = subscribePortfolio(chain.reader, {
      address: injectiveToEth(SENDER),
    })

    expect(await take(updates, 1)).toEqual([
      {
        type: 'bank',
        denom: 'inj',
        amount: '5',
        timestamp: 1_700_000_000_000,
      },
    ])
    expect(chain.connections[0]!.request).toEqual({
      type: '',
      subaccountId: '',
      accountAddress: SENDER,
    })
    expect(chain.connections[0]!.isClosed()).toBe(true)
  })

  it('yields both balances of a subaccount', async () => {
    const chain = createStreamingChain({}, [
      ({ send }) =>
        send(
          {
            type: 'total_balances',
            denom: 'usdt',
            amount: '7.10',
            subaccountId: FIRST,
            timestamp: 1_700_000_000_000n,
          },
          {
            type: 'available_balances',
            denom: 'usdt',
            amount: '0.065',
            subaccountId: FIRST,
            timestamp: 1_700_000_000_000n,
          },
        ),
    ])
    const updates = subscribePortfolio(chain.reader, {
      address: SENDER,
      subaccountId: FIRST,
    })

    expect(await take(updates, 2)).toEqual([
      {
        type: 'totalBalance',
        denom: 'usdt',
        amount: '7.1',
        subaccountId: FIRST,
        timestamp: 1_700_000_000_000,
      },
      {
        type: 'availableBalance',
        denom: 'usdt',
        amount: '0.065',
        subaccountId: FIRST,
        timestamp: 1_700_000_000_000,
      },
    ])
    expect(chain.connections[0]!.request).toEqual({
      type: '',
      subaccountId: FIRST,
      accountAddress: SENDER,
    })
  })

  it('sends its filters again after a reconnect', async () => {
    const chain = createStreamingChain({}, [
      ({ fail }) => fail('UNAVAILABLE'),
      ({ send }) => send({ type: 'total_balances', denom: 'inj', amount: '1' }),
    ])
    const read = take(
      subscribePortfolio(chain.reader, {
        address: SENDER,
        type: 'totalBalance',
        subaccountId: FIRST,
      }),
      1,
    )

    await vi.advanceTimersByTimeAsync(250)

    expect(await read).toMatchObject([{ type: 'totalBalance', amount: '1' }])
    expect(chain.connections.map(({ request }) => request)).toEqual(
      Array.from({ length: 2 }, () => ({
        type: 'total_balances',
        subaccountId: FIRST,
        accountAddress: SENDER,
      })),
    )
  })

  it('fails when the server refuses the stream', async () => {
    const chain = createStreamingChain({}, [
      ({ fail }) => fail('PERMISSION_DENIED'),
    ])
    const error = await catchError(() =>
      take(subscribePortfolio(chain.reader, { address: SENDER }), 1),
    )

    expect(error).toBeInstanceOf(StreamError)
  })

  it.each<[string, Record<string, unknown>]>([
    ['totalBalance without a subaccount', { type: 'totalBalance' }],
    ['availableBalance without a subaccount', { type: 'availableBalance' }],
    ['bank with a subaccount', { type: 'bank', subaccountId: FIRST }],
  ])('rejects the type %s', async (_name, filters) => {
    const chain = createStreamingChain({})
    const error = await catchError(() =>
      subscribePortfolio(chain.reader, {
        address: SENDER,
        ...filters,
      } as SubscribePortfolioRequest),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: 'subaccountId' }] })
    expect(chain.connections).toEqual([])
  })

  it('rejects the subaccount of someone else', () => {
    const { reader } = createTestChain()

    expect(() =>
      subscribePortfolio(reader, { address: SENDER, subaccountId: FOREIGN }),
    ).toThrow(ValidationError)
  })
})

describe('portfolio', () => {
  const READ_ACTIONS = [
    'fetchPortfolio',
    'fetchSubaccountBalances',
    'fetchSubaccounts',
    'prepareDeposit',
    'prepareTransferBetweenSubaccounts',
    'prepareTransferToSubaccount',
    'prepareWithdraw',
    'subscribePortfolio',
  ]

  it('can read and prepare, but not send without a signer', async () => {
    const scope = portfolio()(createTestChain().reader)

    expect(Object.keys(scope)).toEqual(['portfolio'])
    expect(Object.keys(scope.portfolio).sort()).toEqual(READ_ACTIONS)
    expect(
      await scope.portfolio.prepareDeposit({ ...FUNDS, sender: SENDER }),
    ).toHaveProperty('typeUrl')
  })

  it('sends with a signer', async () => {
    const chain = createTestChain()
    const scope = portfolio()(chain.connect())
    const { height } = await scope.portfolio.deposit(FUNDS, FIXED_TX)

    expect(height).toBe(BLOCK_HEIGHT)
    expect(Object.keys(scope.portfolio).sort()).toEqual(
      [
        ...READ_ACTIONS,
        'deposit',
        'withdraw',
        'transferToSubaccount',
        'transferBetweenSubaccounts',
      ].sort(),
    )
  })
})
