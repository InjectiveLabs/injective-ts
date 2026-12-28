import { RpcError } from '@protobuf-ts/runtime-rpc'
import { it, expect, describe, expectTypeOf } from 'vitest'
import {
  MsgSend,
  MsgMultiSend,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { ethToInjective, injectiveToEth } from '../../encoding/index.js'
import {
  signer,
  FIXED_TX,
  catchError,
  BLOCK_HEIGHT,
  createTestChain,
} from '../testing.js'
import {
  ChainError,
  SignerError,
  TimeoutError,
  TransportError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  HttpTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
} from '../../errors/index.js'
import {
  bank,
  send,
  multiSend,
  SendError,
  prepareSend,
  fetchBalance,
  listBalances,
  fetchSupplyOf,
  MultiSendError,
  listTotalSupply,
  prepareMultiSend,
  FetchBalanceError,
  fetchDenomMetadata,
  listDenomsMetadata,
} from './index.js'
import type { Page, Signer, Paginated } from '../../types/index.js'

const { address: SENDER } = await signer.getAccount()
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const OTHER = ethToInjective(`0x${'22'.repeat(20)}`)
const USDT = 'peggy0xdAC17F958D2ee523a2206206994597C13D831ec7'

const USDT_METADATA = {
  base: USDT,
  display: 'USDT',
  name: 'Tether',
  symbol: 'USDT',
  description: 'A stablecoin',
  uri: 'https://example.com/usdt.png',
  uriHash: 'abc',
  decimals: 0,
  denomUnits: [
    { denom: USDT, exponent: 0, aliases: ['microusdt'] },
    { denom: 'USDT', exponent: 6, aliases: [] },
  ],
}

const withMetadata = (metadata: object = USDT_METADATA) =>
  createTestChain({ DenomMetadata: () => ({ metadata }) })

const collect = async <T>(paginated: Paginated<T>): Promise<Page<T>[]> => {
  const pages: Page<T>[] = []

  for await (const page of paginated) {
    pages.push(page)
  }

  return pages
}

const paginate = <T>(items: readonly T[], field: string) => {
  const keyOf = (index: number) => new Uint8Array([0, 255, index])

  return ({ pagination }: any) => {
    const index = pagination.key.length > 0 ? pagination.key[2] : 0

    return {
      [field]: items.slice(index, index + 1),
      pagination: {
        nextKey: index + 1 < items.length ? keyOf(index + 1) : undefined,
      },
    }
  }
}

const COINS = [
  { denom: 'a', amount: '1' },
  { denom: 'b', amount: '20000000000000000000' },
  { denom: 'c', amount: '3' },
]
const BALANCES = [
  { denom: 'a', amount: 1n },
  { denom: 'b', amount: 20_000_000_000_000_000_000n },
  { denom: 'c', amount: 3n },
]

describe('fetchBalance', () => {
  it.each([SENDER, injectiveToEth(SENDER)])(
    'returns the base units of %s',
    async (address) => {
      const { calls, reader } = createTestChain({
        Balance: ({ denom }) => ({
          balance: { denom, amount: '1500000000000000000' },
        }),
      })

      expect(await fetchBalance(reader, { address, denom: 'inj' })).toEqual({
        denom: 'inj',
        amount: 1_500_000_000_000_000_000n,
      })
      expect(calls[0]!.request).toEqual({ address: SENDER, denom: 'inj' })
    },
  )

  it('is zero when the node returns no balance', async () => {
    const { reader } = createTestChain({ Balance: () => ({}) })

    expect(
      await fetchBalance(reader, { address: SENDER, denom: 'inj' }),
    ).toEqual({ denom: 'inj', amount: 0n })
  })

  it('rejects invalid input without a request', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      fetchBalance(reader, { address: 'inj1nope', denom: '' }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).issues).toEqual([
      { path: 'address', message: 'Invalid address: inj1nope' },
      { path: 'denom', message: 'Expected a denom' },
    ])
    expect(calls).toEqual([])
  })
})

describe('listBalances', () => {
  const createChain = () =>
    createTestChain({ AllBalances: paginate(COINS, 'balances') })

  it('iterates over every page', async () => {
    const { calls, reader } = createChain()
    const pages = await collect(
      listBalances(reader, {
        limit: 1,
        reverse: true,
        address: injectiveToEth(SENDER),
      }),
    )

    expect(pages.flatMap(({ items }) => items)).toEqual(BALANCES)
    expect(pages.at(-1)).not.toHaveProperty('nextCursor')
    expect(calls).toHaveLength(3)
    expect(calls[1]!.request).toMatchObject({
      address: SENDER,
      pagination: {
        limit: 1n,
        reverse: true,
        key: new Uint8Array([0, 255, 1]),
      },
    })
  })

  it('resumes from a cursor, by method or in the request', async () => {
    const { reader } = createChain()
    const balances = listBalances(reader, { address: SENDER, limit: 1 })
    const { items, nextCursor } = await balances.firstPage()

    expect(items).toEqual([BALANCES[0]])
    expect(nextCursor).toMatch(/^[\w-]+$/)
    expect((await balances.from(nextCursor).firstPage()).items).toEqual([
      BALANCES[1],
    ])
    expect(
      await collect(
        listBalances(reader, {
          limit: 1,
          address: injectiveToEth(SENDER),
          cursor: nextCursor,
        }),
      ),
    ).toHaveLength(2)
  })

  it('rejects the cursor of another query', async () => {
    const { reader } = createChain()
    const { nextCursor: cursor } = await listBalances(reader, {
      address: SENDER,
    }).firstPage()

    expect(() => listBalances(reader, { address: RECIPIENT, cursor })).toThrow(
      'different query',
    )
    expect(() =>
      listBalances(reader, { address: SENDER, cursor, limit: 5 }),
    ).toThrow(ValidationError)
    expect(() => listTotalSupply(reader, { cursor })).toThrow('different query')
  })

  it.each([0, -1, 1.5])('rejects the limit %d', (limit) => {
    expect(() =>
      listBalances(createChain().reader, { address: SENDER, limit }),
    ).toThrow(ValidationError)
  })
})

describe('supply', () => {
  it('fetches the supply of a denom', async () => {
    const { reader } = createTestChain({
      SupplyOf: ({ denom }) => ({ amount: { denom, amount: '100' } }),
    })

    expect(await fetchSupplyOf(reader, { denom: USDT })).toEqual({
      denom: USDT,
      amount: 100n,
    })
  })

  it('lists the supply of every denom', async () => {
    const { reader } = createTestChain({
      TotalSupply: paginate(COINS, 'supply'),
    })
    const pages = await collect(listTotalSupply(reader))

    expect(pages.flatMap(({ items }) => items)).toEqual(BALANCES)
  })
})

describe('denom metadata', () => {
  it('returns the metadata, with the decimals of the display unit', async () => {
    const { reader } = withMetadata()

    expect(await fetchDenomMetadata(reader, { denom: USDT })).toEqual({
      ...USDT_METADATA,
      decimals: 6,
    })
  })

  it.each([
    ['the decimals field', { decimals: 8 }, 8],
    ['the largest unit, without a display one', { display: '' }, 6],
    ['the display unit, even if it is the base', { display: USDT }, 0],
    ['nothing', { denomUnits: [] }, undefined],
  ])('takes the decimals from %s', async (_source, overrides, decimals) => {
    const { reader } = withMetadata({ ...USDT_METADATA, ...overrides })
    const metadata = await fetchDenomMetadata(reader, { denom: USDT })

    expect(metadata.decimals).toBe(decimals)
  })

  it('lists the metadata of every denom', async () => {
    const { reader } = createTestChain({
      DenomsMetadata: paginate(
        [USDT_METADATA, { ...USDT_METADATA, symbol: 'USDC' }],
        'metadatas',
      ),
    })
    const pages = await collect(listDenomsMetadata(reader))

    expect(pages.map(({ items }) => items.map(({ symbol }) => symbol))).toEqual(
      [['USDT'], ['USDC']],
    )
  })
})

describe('prepareSend', () => {
  const amountOf = ({ value }: { value: Uint8Array }) =>
    MsgSend.fromBinary(value).amount[0]!.amount

  it('encodes the message for every way of signing', async () => {
    const { calls, reader } = createTestChain()
    const msg = await prepareSend(reader, {
      from: injectiveToEth(SENDER),
      to: injectiveToEth(RECIPIENT),
      amount: '1.5',
      denom: 'inj',
    })
    const amount = [{ denom: 'inj', amount: '1500000000000000000' }]
    const json = { from_address: SENDER, to_address: RECIPIENT, amount }

    expect(msg.typeUrl).toBe('/cosmos.bank.v1beta1.MsgSend')
    expect(MsgSend.fromBinary(msg.value)).toEqual({
      fromAddress: SENDER,
      toAddress: RECIPIENT,
      amount,
    })
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': msg.typeUrl, ...json }),
    )
    expect(msg.toAmino!()).toEqual({ type: 'cosmos-sdk/MsgSend', value: json })
    expect(calls).toEqual([])
  })

  it('looks up the decimals of a denom once', async () => {
    const chain = withMetadata()
    const prepare = (amount: string) =>
      prepareSend(chain.connect(), { to: RECIPIENT, denom: USDT, amount })

    const msgs = await Promise.all([prepare('1.5'), prepare('2')])

    expect(msgs.map(amountOf)).toEqual(['1500000', '2000000'])
    expect(amountOf(await prepare('0.000001'))).toBe('1')
    expect(chain.methods()).toEqual(['DenomMetadata'])
  })

  it('does not take a 404 of the HTTP server for an unknown denom', async () => {
    const lookUp = (failure: Error) =>
      catchError(() =>
        prepareSend(
          createTestChain({
            DenomMetadata: () => Promise.reject(failure),
          }).connect(),
          { to: RECIPIENT, denom: USDT, amount: '1' },
        ),
      )

    expect(await lookUp(new RpcError('no', 'NOT_FOUND'))).toBeInstanceOf(
      ValidationError,
    )
    expect(
      await lookUp(
        Object.assign(new RpcError('no', 'NOT_FOUND'), {
          cause: new HttpTransportError('Not Found', { status: 404 }),
        }),
      ),
    ).toBeInstanceOf(GrpcTransportError)
  })

  it('looks up the decimals again after a failure', async () => {
    let isDown = true
    const chain = createTestChain({
      DenomMetadata: () => {
        if (isDown) {
          throw new RpcError('down', 'INTERNAL')
        }

        return { metadata: USDT_METADATA }
      },
    })
    const prepare = () =>
      prepareSend(chain.connect(), { to: RECIPIENT, denom: USDT, amount: '1' })

    await expect(prepare()).rejects.toThrow(GrpcTransportError)
    isDown = false
    expect(amountOf(await prepare())).toBe('1000000')
  })

  it('keeps waiting for the decimals when another caller aborts', async () => {
    const chain = withMetadata()
    const controller = new AbortController()
    const request = { to: RECIPIENT, from: SENDER, denom: USDT, amount: '1' }
    const aborted = catchError(() =>
      prepareSend(chain.reader, request, { signal: controller.signal }),
    )
    const other = prepareSend(chain.reader, request)

    controller.abort()

    expect(await aborted).toMatchObject({ code: 'CANCELLED' })
    expect(amountOf(await other)).toBe('1000000')
    expect(chain.methods()).toEqual(['DenomMetadata'])
  })

  it.each([
    ['a bigint', { amount: 25n }, '25'],
    ['raw', { amount: '25', raw: true }, '25'],
    ['explicit decimals', { amount: '2.5', decimals: 1 }, '25'],
  ])('looks up nothing with %s', async (_case, coin, expected) => {
    const { calls, reader } = createTestChain()
    const msg = await prepareSend(reader, {
      from: SENDER,
      to: RECIPIENT,
      denom: USDT,
      ...coin,
    })

    expect(amountOf(msg)).toBe(expected)
    expect(calls).toEqual([])
  })

  it.each([
    { amount: 0n },
    { amount: -1n },
    { amount: '0.0' },
    { amount: '-1' },
    { amount: '' },
    { amount: '.' },
    { amount: '1e18' },
    { amount: '1.5', raw: true },
    { amount: '0', raw: true },
    { amount: '1.23', decimals: 1 },
    { amount: 1 as unknown as string },
  ])('rejects $amount', async (coin) => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      prepareSend(reader, {
        from: SENDER,
        to: RECIPIENT,
        denom: 'inj',
        ...coin,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).issues[0]!.path).toBe('amount')
    expect(calls).toEqual([])
  })

  it.each([
    ['is missing', () => Promise.reject(new RpcError('none', 'NOT_FOUND'))],
    [
      'does not tell',
      () => ({ metadata: { ...USDT_METADATA, denomUnits: [] } }),
    ],
  ])('asks for the decimals when the metadata %s', async (_case, handler) => {
    const { reader } = createTestChain({ DenomMetadata: handler })
    const error = await catchError(() =>
      prepareSend(reader, {
        from: SENDER,
        to: RECIPIENT,
        amount: '1',
        denom: USDT,
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({
      message: expect.stringContaining('Pass `decimals`'),
      issues: [{ path: 'amount' }],
    })
  })

  it('defaults to the address of the signer, of any type', async () => {
    const eip712: Signer = {
      type: 'eip712',
      getAddress: async () => injectiveToEth(SENDER),
      signTypedData: () => expect.unreachable(),
    }

    for (const attached of [signer, eip712]) {
      const context = createTestChain().connect(attached)
      const msg = await prepareSend(context, {
        to: RECIPIENT,
        amount: '1',
        denom: 'inj',
      })

      expect(MsgSend.fromBinary(msg.value).fromAddress).toBe(SENDER)
    }
  })

  it('needs either a sender or a signer', async () => {
    const error = await catchError(() =>
      prepareSend(createTestChain().reader, {
        to: RECIPIENT,
        amount: '1',
        denom: 'inj',
      }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: 'from' }] })
  })
})

describe('prepareMultiSend', () => {
  it('has the sender pay the total, with sorted coins', async () => {
    const chain = withMetadata()
    const msg = await prepareMultiSend(chain.reader, {
      from: injectiveToEth(SENDER),
      outputs: [
        {
          to: injectiveToEth(RECIPIENT),
          coins: [
            { denom: USDT, amount: '1000000', raw: true },
            { denom: 'inj', amount: '0.5' },
            { denom: 'inj', amount: 500_000_000_000_000_000n },
          ],
        },
        { to: OTHER, coins: [{ denom: USDT, amount: '2' }] },
      ],
    })
    const inj = { denom: 'inj', amount: '1000000000000000000' }
    const json = {
      inputs: [
        { address: SENDER, coins: [inj, { denom: USDT, amount: '3000000' }] },
      ],
      outputs: [
        {
          address: RECIPIENT,
          coins: [inj, { denom: USDT, amount: '1000000' }],
        },
        { address: OTHER, coins: [{ denom: USDT, amount: '2000000' }] },
      ],
    }

    expect(MsgMultiSend.fromBinary(msg.value)).toEqual(json)
    expect(JSON.stringify(msg.toProtoJson!())).toBe(
      JSON.stringify({ '@type': '/cosmos.bank.v1beta1.MsgMultiSend', ...json }),
    )
    expect(msg.toAmino!()).toEqual({
      type: 'cosmos-sdk/MsgMultiSend',
      value: json,
    })
    expect(chain.methods()).toEqual(['DenomMetadata'])
  })

  it('defaults to the address of the signer', async () => {
    const request = {
      outputs: [{ to: RECIPIENT, coins: [{ denom: 'inj', amount: 3n }] }],
    }
    const chain = createTestChain()
    const msg = await prepareMultiSend(chain.connect(), request)
    const error = await catchError(() =>
      prepareMultiSend(chain.reader, request),
    )

    expect(MsgMultiSend.fromBinary(msg.value).inputs[0]!.address).toBe(SENDER)
    expect(error).toMatchObject({ issues: [{ path: 'from' }] })
  })

  it.each([
    ['no outputs', [], 'outputs'],
    ['an output without coins', [{ to: OTHER, coins: [] }], 'outputs.0.coins'],
  ])('rejects %s', async (_case, outputs, path) => {
    const error = await catchError(() =>
      prepareMultiSend(createTestChain().reader, { from: SENDER, outputs }),
    )

    expect(error).toMatchObject({ issues: [{ path }] })
  })

  it('checks everything before the first request', async () => {
    const { calls, reader } = createTestChain()
    const error = await catchError(() =>
      prepareMultiSend(reader, {
        from: SENDER,
        outputs: [
          { to: RECIPIENT, coins: [{ amount: '1', denom: USDT }] },
          { to: OTHER, coins: [{ amount: '0', denom: 'inj' }] },
        ],
      }),
    )

    expect(error).toMatchObject({
      issues: [{ path: 'outputs.1.coins.0.amount' }],
    })
    expect(calls).toEqual([])
  })
})

describe('send', () => {
  const REQUEST = { to: RECIPIENT, amount: '1.5', denom: 'inj' }

  it('resolves with the receipt once included', async () => {
    const chain = createTestChain()
    const receipt = await send(chain.connect(), REQUEST, FIXED_TX)
    const [tx] = chain.accepted

    expect(receipt).toMatchObject({ txHash: tx!.hash, height: BLOCK_HEIGHT })
    expect(tx!.body.messages).toHaveLength(1)
    expect(MsgSend.fromBinary(tx!.body.messages[0]!.value)).toEqual({
      fromAddress: SENDER,
      toAddress: RECIPIENT,
      amount: [{ denom: 'inj', amount: '1500000000000000000' }],
    })
  })

  it('resolves with a handle once accepted', async () => {
    const chain = createTestChain()
    const handle = await send(chain.connect(), REQUEST, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(chain.methods()).toEqual(['Account', 'BroadcastTx'])
    expect(await handle.waitForInclusion()).toMatchObject({
      txHash: handle.txHash,
      height: BLOCK_HEIGHT,
    })
  })

  it('asks neither the signer nor the node when the input is invalid', async () => {
    const { calls, connect } = createTestChain()
    const attached: Signer = {
      type: 'digest',
      getAccount: () => expect.unreachable(),
      signDigest: () => expect.unreachable(),
    }
    const error = await catchError(() =>
      send(connect(attached), { to: 'nope', amount: '1', denom: 'inj' }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(SendError.isError(error)).toBe(true)
    expect(calls).toEqual([])
  })

  it('never picks a denom on its own', async () => {
    const { calls, connect } = createTestChain()
    const error = await catchError(() =>
      // @ts-expect-error the denom is required
      send(connect(), { to: RECIPIENT, amount: '1' }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: 'denom' }] })
    expect(calls).toEqual([])
  })

  it('rejects another sender instead of ignoring it', async () => {
    const { calls, connect } = createTestChain()
    const request = { ...REQUEST, from: OTHER }
    const error = await catchError(() => send(connect(), request))

    expect(error).toMatchObject({ issues: [{ path: 'from' }] })
    expect(calls).toEqual([])
  })

  it.each([
    [{ confirm: 'later' }, 'confirm'],
    [{ timeout: 0 }, 'timeout'],
    [{ timeout: Infinity }, 'timeout'],
    [{ pollIntervalMs: NaN }, 'pollIntervalMs'],
    [{ timeoutHeight: 5 }, 'timeoutHeight'],
    [{ gas: { limit: 0n } }, 'gas.limit'],
    [{ gas: { limit: 200_000 } }, 'gas.limit'],
    [{ gas: { price: -1n } }, 'gas.price'],
    [{ gas: { adjustment: 0 } }, 'gas.adjustment'],
    [{ feeMode: { type: 'free' } }, 'feeMode.type'],
    [{ feeMode: { type: 'feeGrant', granter: 'x' } }, 'feeMode.granter'],
    [{ feeMode: { type: 'feePayer' } }, 'feeMode.feePayer'],
    [{ feeMode: { type: 'feePayer', feePayer: OTHER } }, 'feeMode'],
    [
      {
        feeMode: {
          type: 'feePayer',
          feePayer: OTHER,
          coSign: () => undefined,
          feePayerSignature: new Uint8Array(64),
        },
      },
      'feeMode',
    ],
  ])('rejects the options %o before anything else', async (options, path) => {
    const { calls, connect } = createTestChain()
    const attached: Signer = {
      type: 'digest',
      getAccount: () => expect.unreachable(),
      signDigest: () => expect.unreachable(),
    }
    const request = { to: RECIPIENT, amount: '1', denom: USDT }
    const outputs = [{ to: OTHER, coins: [{ amount: '1', denom: USDT }] }]
    const errors = await Promise.all([
      catchError(() => send(connect(attached), request, options as object)),
      catchError(() =>
        multiSend(connect(attached), { outputs }, options as object),
      ),
    ])

    for (const error of errors) {
      expect(error).toBeInstanceOf(ValidationError)
      expect(error).toMatchObject({ issues: [{ path }] })
    }

    expect(calls).toEqual([])
  })

  it('has a guard for whatever can go wrong', async () => {
    const rejected = createTestChain({
      BroadcastTx: () => ({
        txResponse: { code: 5, codespace: 'sdk', rawLog: 'insufficient funds' },
      }),
    })
    const lost = createTestChain({
      BroadcastTx: () => {
        throw new RpcError('gone', 'UNAVAILABLE')
      },
    })
    const declined: Signer = {
      ...signer,
      type: 'cosmos-direct',
      getAccount: () => signer.getAccount(),
      signDirect: () => Promise.reject(new UserRejectedError('No')),
    }
    const cases = [
      [rejected.connect(), ChainError],
      [lost.connect(), AmbiguousBroadcastError],
      [createTestChain().connect(declined), UserRejectedError],
    ] as const

    for (const [context, errorClass] of cases) {
      const error = await catchError(() => send(context, REQUEST, FIXED_TX))

      expect(error).toBeInstanceOf(errorClass)
      expect(SendError.isError(error)).toBe(true)
    }

    expect(SendError.isError(new Error('Other'))).toBe(false)
  })
})

describe('multiSend', () => {
  const REQUEST = {
    outputs: [
      { to: RECIPIENT, coins: [{ denom: 'inj', amount: '1' }] },
      { to: OTHER, coins: [{ denom: 'inj', amount: '2' }] },
    ],
  }

  it('sends one message, with either confirmation', async () => {
    const chain = createTestChain()
    const context = chain.connect()
    const receipt = await multiSend(context, REQUEST, FIXED_TX)
    const handle = await multiSend(context, REQUEST, {
      ...FIXED_TX,
      confirm: 'broadcast',
    })

    expect(receipt.height).toBe(BLOCK_HEIGHT)
    expect(chain.accepted.map(({ hash }) => hash)).toEqual([
      receipt.txHash,
      handle.txHash,
    ])
    expect(
      chain.accepted.map(({ body }) =>
        body.messages.map(({ typeUrl }) => typeUrl),
      ),
    ).toEqual([
      ['/cosmos.bank.v1beta1.MsgMultiSend'],
      ['/cosmos.bank.v1beta1.MsgMultiSend'],
    ])
  })

  it('rejects another sender', async () => {
    const chain = createTestChain()
    const request = { ...REQUEST, from: OTHER }
    const error = await catchError(() => multiSend(chain.connect(), request))

    expect(MultiSendError.isError(error)).toBe(true)
    expect(error).toMatchObject({ issues: [{ path: 'from' }] })
    expect(chain.calls).toEqual([])
  })
})

describe('error unions', () => {
  const describeFailure = (error: SendError): string => {
    if (!FetchBalanceError.isError(error)) {
      expectTypeOf(error).not.toBeNever()
      expectTypeOf<ChainError>().toExtend<typeof error>()

      return 'not a read error'
    }

    expectTypeOf(error).not.toBeNever()

    switch (error.name) {
      case 'ValidationError':
        expectTypeOf(error).toEqualTypeOf<ValidationError>()

        return `invalid: ${error.issues.length}`
      case 'TimeoutError':
        expectTypeOf(error).toEqualTypeOf<TimeoutError>()

        return 'timeout'
      default:
        return 'transport'
    }
  }

  it('tells the errors apart', () => {
    expect(describeFailure(new ChainError('x'))).toBe('not a read error')
    expect(describeFailure(new ValidationError('x'))).toBe('invalid: 1')
    expect(describeFailure(new TimeoutError('x'))).toBe('timeout')
    expect(describeFailure(new GrpcTransportError('x'))).toBe('transport')
  })

  it('keeps subclasses assignable to their base class', () => {
    expectTypeOf<SequenceMismatchError>().toExtend<ChainError>()
    expectTypeOf<UserRejectedError>().toExtend<SignerError>()
    expectTypeOf<TimeoutError>().toExtend<TransportError>()
    expectTypeOf<ChainError>().not.toExtend<TransportError>()
    expectTypeOf<ChainError>().not.toExtend<SequenceMismatchError>()

    expect(new SequenceMismatchError('x').name).toBe('SequenceMismatchError')
    expect(new UserRejectedError('x').name).toBe('UserRejectedError')
  })
})

describe('bank', () => {
  const READ_ACTIONS = [
    'fetchBalance',
    'fetchDenomMetadata',
    'fetchSupplyOf',
    'listBalances',
    'listDenomsMetadata',
    'listTotalSupply',
    'prepareMultiSend',
    'prepareSend',
  ]

  it('can prepare but not send without a signer', async () => {
    const scope = bank()(createTestChain().reader)
    const request = { from: SENDER, to: RECIPIENT, amount: '1', denom: 'inj' }

    expect(Object.keys(scope)).toEqual(['bank'])
    expect(Object.keys(scope.bank).sort()).toEqual(READ_ACTIONS)
    expect(await scope.bank.prepareSend(request)).toHaveProperty('typeUrl')
  })

  it('sends with a signer', async () => {
    const chain = createTestChain()
    const scope = bank()(chain.connect())
    const { height } = await scope.bank.send(
      { to: RECIPIENT, amount: '1', denom: 'inj' },
      FIXED_TX,
    )

    expect(Object.keys(scope.bank).sort()).toEqual(
      [...READ_ACTIONS, 'send', 'multiSend'].sort(),
    )
    expect(height).toBe(BLOCK_HEIGHT)
  })
})
