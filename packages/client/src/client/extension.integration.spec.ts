import { autosign } from '@injectivelabs/client/autosign'
import { it, expect, describe, expectTypeOf } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { send, simulate } from '@injectivelabs/client/actions/tx'
import { prepareExec } from '@injectivelabs/client/actions/authz'
import {
  execute,
  migrate,
  instantiate,
} from '@injectivelabs/client/actions/wasm'
import { MsgMint } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/tx_pb'
import { Query } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/query_pb'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/query_pb.client'
import {
  TxWriteError,
  createClient,
  ValidationError,
  createBaseClient,
  GrpcTransportError,
} from '@injectivelabs/client'
import {
  invalid,
  validateInput,
  encodeProtoMsg,
  defineExtension,
  createAddressSchema,
} from '@injectivelabs/client/extension'
import { fail, createGrpcWebFetch } from './testing.js'
import {
  PRIMARY,
  createNode,
  decodeExec,
  toTypeUrls,
  PRIVATE_KEY,
  createWallet,
  isSignedByWallet,
} from './fakeNode.js'
import type { QueryOptions } from '@injectivelabs/client/extension'
import type {
  Signer,
  TxReceipt,
  TxStatusEvent,
  RequestOptions,
  BroadcastHandle,
  StrictTxOptions,
  ExecuteTxOptions,
  IncludedTxOptions,
} from '@injectivelabs/client'
import type { RpcHandlers } from './testing.js'

type MintRequest = { readonly denom: string; readonly amount: string }

const MSG_MINT = '/injective.tokenfactory.v1beta1.MsgMint'
const DENOM = `factory/${PRIMARY}/gold`
const MINT = { denom: DENOM, amount: '5' }
const ELSEWHERE = 'https://factory.test'

const encodeMint = (sender: string, { denom, amount }: MintRequest) =>
  encodeProtoMsg({
    type: MsgMint,
    aminoType: 'injective/tokenfactory/mint',
    message: { sender, amount: { denom, amount } },
  })

const tokenFactory = ({ endpoint }: Pick<QueryOptions, 'endpoint'> = {}) =>
  defineExtension({
    name: 'tokenFactory',
    state: () => new Map<string, readonly string[]>(),
    read: (context) => ({
      fetchDenoms: async (address: string, options?: RequestOptions) => {
        const creator = validateInput(createAddressSchema(), address)
        const { denoms } = await context.query(
          QueryClient,
          (service, call) => service.denomsFromCreator({ creator }, call),
          { ...options, endpoint },
        )

        context.state.set(creator, denoms)

        return denoms
      },
      knownDenoms: (address: string) => context.state.get(address),
    }),
    write: (context) => ({
      mint: async <
        Options extends StrictTxOptions<Options> = IncludedTxOptions,
      >(
        request: MintRequest,
        options?: Options,
      ) => {
        const sender = await context.getAddress()

        if (!context.state.get(sender)?.includes(request.denom)) {
          throw invalid('denom', 'Expected a denom that was fetched before')
        }

        return send(context, encodeMint(sender, request), options)
      },
    }),
  })

const createFactoryNode = (handlers: RpcHandlers = {}) => {
  const node = createNode()
  const calls: { readonly endpoint: string; readonly headers: Headers }[] = []
  const createFetch = (endpoint: string) =>
    createGrpcWebFetch({
      endpoint,
      services: [Query],
      handlers: {
        DenomsFromCreator: () => ({ denoms: [DENOM] }),
        ...handlers,
      },
      onCall: (_method, headers) => calls.push({ endpoint, headers }),
    })
  const factories = [createFetch(node.endpoint), createFetch(ELSEWHERE)]
  const fetch: typeof globalThis.fetch = (input, init) => {
    const { origin, pathname } = new URL(String(input))

    if (!pathname.startsWith(`/${Query.typeName}/`)) {
      return node.fetch(input, init)
    }

    return factories[origin === ELSEWHERE ? 1 : 0]!(input, init)
  }

  return { ...node, calls, options: { ...node.options, fetch } }
}

describe('an extension of a third party', () => {
  it('reads, keeps state for the signer, and sends its own message', async () => {
    const node = createFactoryNode()
    const primary = createWallet()
    const readOnly = createClient(node.options).extend(tokenFactory())

    expect(await readOnly.tokenFactory.fetchDenoms(PRIMARY)).toEqual([DENOM])

    const client = readOnly.withSigner(primary.wallet)
    const { txHash } = await client.tokenFactory.mint(MINT)

    expect(txHash).toBe(node.last().hash)
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_MINT])
    expect(MsgMint.fromBinary(node.last().msgs[0]!.value)).toEqual({
      receiver: '',
      sender: PRIMARY,
      amount: { denom: DENOM, amount: '5' },
    })
  })

  it('resolves with what `confirm` asks for, like the built-in scopes', async () => {
    const node = createFactoryNode()
    const { wallet } = createWallet()
    const client = createClient({ ...node.options, signer: wallet }).extend(
      tokenFactory(),
    )
    const { mint } = client.tokenFactory

    await client.tokenFactory.fetchDenoms(PRIMARY)

    const receipt = await mint(MINT)
    const included = await mint(MINT, { memo: 'hi', confirm: 'included' })
    const handle = await mint(MINT, { confirm: 'broadcast' })
    const either = await mint(MINT, { memo: 'hi' } as ExecuteTxOptions)

    expect((await handle.waitForInclusion()).txHash).toBe(handle.txHash)
    expectTypeOf(receipt).toEqualTypeOf<TxReceipt>()
    expectTypeOf(included).toEqualTypeOf<TxReceipt>()
    expectTypeOf(handle).toEqualTypeOf<BroadcastHandle>()
    expectTypeOf(either).toEqualTypeOf<TxReceipt | BroadcastHandle>()
  })

  it('always resolves with a receipt when it takes `IncludedTxOptions`', () => {
    const { simple } = createClient({ signer: createWallet().wallet }).extend(
      defineExtension({
        name: 'simple',
        write: (context) => ({
          mint: async (request: MintRequest, options?: IncludedTxOptions) =>
            send(
              context,
              encodeMint(await context.getAddress(), request),
              options,
            ),
        }),
      }),
    )
    const valid = () =>
      simple.mint(MINT, { memo: 'hi', onStatus: ({ stage }) => stage })
    const invalidOptions = () => [
      // @ts-expect-error: misspelled
      simple.mint(MINT, { memo: 'hi', timeoutBlock: 5 }),
      // @ts-expect-error: resolves with a handle
      simple.mint(MINT, { confirm: 'broadcast' }),
    ]

    expectTypeOf(simple.mint).returns.resolves.toEqualTypeOf<TxReceipt>()
    expectTypeOf(valid).returns.resolves.toEqualTypeOf<TxReceipt>()
    expectTypeOf(invalidOptions).toBeFunction()
  })

  it('passes the type of `confirm` on to contracts as well', () => {
    const client = createClient({ signer: createWallet().wallet })
    const wrap = <Options extends StrictTxOptions<Options>>(
      options: Options,
    ) => ({
      execute: () => execute(client, { contract: PRIMARY, msg: {} }, options),
      migrate: () =>
        migrate(client, { codeId: 1n, contract: PRIMARY, msg: {} }, options),
      instantiate: () =>
        instantiate(client, { codeId: 1n, label: 'vault', msg: {} }, options),
    })
    const included = wrap({ memo: 'hi' })
    const broadcast = wrap({ confirm: 'broadcast' })

    expectTypeOf(included.execute).returns.resolves.toEqualTypeOf<TxReceipt>()
    expectTypeOf(included.migrate).returns.resolves.toEqualTypeOf<TxReceipt>()
    expectTypeOf(
      included.instantiate,
    ).returns.resolves.toEqualTypeOf<TxReceipt>()
    expectTypeOf(
      broadcast.execute,
    ).returns.resolves.toEqualTypeOf<BroadcastHandle>()
    expectTypeOf(
      broadcast.migrate,
    ).returns.resolves.toEqualTypeOf<BroadcastHandle>()
    expectTypeOf(
      broadcast.instantiate,
    ).returns.resolves.toEqualTypeOf<BroadcastHandle>()
  })

  it('does not compile with a misspelled option', () => {
    const context = createClient({ signer: createWallet().wallet }).extend(
      tokenFactory(),
    )
    const msg = encodeMint(PRIMARY, MINT)
    const contract = { contract: PRIMARY, msg: {} }
    const code = { codeId: 1n, msg: {} }
    const typos = () => [
      // @ts-expect-error: alone
      send(context, msg, { memmo: 'hi' }),
      // @ts-expect-error: next to a valid one
      send(context, msg, { memo: 'hi', timeoutBlock: 5 }),
      // @ts-expect-error: with a handle
      send(context, msg, { confirm: 'broadcast', timeoutBlock: 5 }),
      // @ts-expect-error: in the gas
      send(context, msg, { gas: { limit: 1n, prize: 1n } }),
      // @ts-expect-error: in the fee mode
      send(context, msg, { feeMode: { type: 'feeGrant', grantor: PRIMARY } }),
      // @ts-expect-error: one timeout or the other
      send(context, msg, { timeoutBlocks: 5, timeoutHeight: 5n }),
      // @ts-expect-error
      execute(context, contract, { memo: 'hi', timeoutBlock: 5 }),
      // @ts-expect-error
      migrate(context, { ...code, ...contract }, { memo: '', timeoutBlock: 5 }),
      // @ts-expect-error
      instantiate(context, { ...code, label: 'a' }, { memo: '', prize: 5 }),
      // @ts-expect-error: through a wrapper
      context.tokenFactory.mint(MINT, { memo: 'hi', timeoutBlock: 5 }),
      // @ts-expect-error: through a wrapper, in the gas
      context.tokenFactory.mint(MINT, { gas: { limit: 1n, prize: 1n } }),
    ]
    const valid = () =>
      context.tokenFactory.mint(MINT, {
        memo: 'hi',
        confirm: 'broadcast',
        timeoutHeight: 5n,
        gas: { limit: 1n, price: 1n },
        signal: new AbortController().signal,
        feeMode: { type: 'feeGrant', granter: PRIMARY },
        onStatus: ({ stage }: TxStatusEvent) => stage,
      })
    const watched = () => [
      send(context, msg, { onStatus: ({ stage }) => stage }),
      context.tokenFactory.mint(MINT, { onStatus: ({ stage }) => stage }),
    ]
    const isFast = Math.random() > 2
    const maybe = () =>
      send(context, msg, isFast ? { confirm: 'broadcast' } : { memo: 'hi' })
    const spread = () =>
      send(context, msg, {
        memo: 'hi',
        ...(isFast && { confirm: 'broadcast' as const }),
      })

    expectTypeOf(typos).toBeFunction()
    expectTypeOf(valid).returns.resolves.toEqualTypeOf<BroadcastHandle>()
    expectTypeOf(watched).returns.toEqualTypeOf<Promise<TxReceipt>[]>()
    expectTypeOf(maybe).returns.resolves.toEqualTypeOf<
      TxReceipt | BroadcastHandle
    >()
    expectTypeOf(spread).returns.resolves.toEqualTypeOf<
      TxReceipt | BroadcastHandle
    >()
  })

  it('has one state for each client that it is attached to', async () => {
    const { options } = createFactoryNode()
    const extension = tokenFactory()
    const first = createBaseClient(options).extend(extension)
    const second = createBaseClient(options).extend(extension)
    const { mint } = second.withSigner(createWallet().wallet).tokenFactory

    await first.tokenFactory.fetchDenoms(PRIMARY)

    expect(first.tokenFactory.knownDenoms(PRIMARY)).toEqual([DENOM])
    expect(second.tokenFactory.knownDenoms(PRIMARY)).toBeUndefined()
    await expect(mint(MINT)).rejects.toSatisfy(TxWriteError.isError)
  })

  it.each(['before', 'after'])(
    'is signed for by the session when attached %s autosign',
    async (position) => {
      const node = createFactoryNode()
      const session = autosign({
        grants: [{ authorization: { type: 'generic', msgTypeUrl: MSG_MINT } }],
      })
      const base = createBaseClient({
        ...node.options,
        signer: createWallet().wallet,
      })
      const client =
        position === 'before'
          ? base.extend(tokenFactory()).extend(session)
          : base.extend(session).extend(tokenFactory())

      await client.tokenFactory.fetchDenoms(PRIMARY)

      const { sessionAddress } = await client.autosign.setup()

      await client.tokenFactory.mint(MINT)

      const { msgs } = decodeExec(node.last())

      expect(node.last().signedBy).toBe(sessionAddress)
      expect(MsgMint.fromBinary(msgs[0]!.value).sender).toBe(PRIMARY)
    },
  )
})

describe('query', () => {
  const headers = { authorization: 'secret' }

  it('retries and maps errors like the reads of the client', async () => {
    const answers = [fail(14), () => ({ denoms: [DENOM] }), fail(3)]
    const { calls, options } = createFactoryNode({
      DenomsFromCreator: (request) => answers.shift()!(request),
    })
    const { tokenFactory: scope } =
      createBaseClient(options).extend(tokenFactory())

    expect(await scope.fetchDenoms(PRIMARY)).toEqual([DENOM])
    expect(calls).toHaveLength(2)

    const error = await scope.fetchDenoms(PRIMARY).catch((cause) => cause)

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' })
  })

  it('sends the headers of the client only to its network', async () => {
    const { calls, endpoint, options } = createFactoryNode()
    const client = createBaseClient({ ...options, headers })
    const call = { headers: { 'x-call': '1' } }

    await client.extend(tokenFactory()).tokenFactory.fetchDenoms(PRIMARY, call)
    await client
      .extend(tokenFactory({ endpoint: { url: ELSEWHERE } }))
      .tokenFactory.fetchDenoms(PRIMARY, call)

    expect(
      calls.map((sent) => [
        sent.endpoint,
        sent.headers.get('authorization'),
        sent.headers.get('x-call'),
      ]),
    ).toEqual([
      [endpoint, 'secret', '1'],
      [ELSEWHERE, null, '1'],
    ])
  })
})

describe('a message without the encoding of the signer', () => {
  const AMINO: Signer = {
    type: 'cosmos-amino',
    signAmino: () => expect.unreachable(),
    getAccount: () => fromPrivateKey(PRIVATE_KEY).getAccount(),
  }
  const V1: Signer = {
    ...fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }),
    eip712Version: 'v1',
  }
  const V2: Signer = { ...V1, eip712Version: 'v2' }
  const message = { sender: PRIMARY, amount: MINT }
  const plain = encodeProtoMsg({ message, type: MsgMint })
  const { toProtoJson: _toProtoJson, ...binary } = plain

  it.each([
    ['Amino', AMINO, plain],
    ['EIP-712 V1', V1, plain],
    ['EIP-712 V2', V2, binary],
  ])('is rejected before any request: %s', async (_name, signer, msg) => {
    const client = createBaseClient({
      signer,
      fetch: () => expect.unreachable(),
    })
    const exec = await prepareExec(client, { msgs: msg, grantee: PRIMARY })

    for (const attempt of [
      send(client, msg),
      send(client, exec),
      simulate(client, exec),
    ]) {
      const error = await attempt.catch((cause) => cause)

      expect(error).toBeInstanceOf(ValidationError)
      expect(error.issues).toMatchObject([{ path: 'msgs.0' }])
      expect(error.message).toContain(MSG_MINT)
    }
  })
})

describe('types', () => {
  it('does not send with a client that has no signer', () => {
    const readOnly = createBaseClient()
    const msg = encodeMint(PRIMARY, MINT)
    // @ts-expect-error sending needs a signer
    const attempt = () => send(readOnly, msg)

    expectTypeOf(attempt).toBeFunction()
  })

  it('has the write when a read has the same name', async () => {
    const readOnly = createBaseClient().extend(
      defineExtension({
        name: 'account',
        read: () => ({ getAddress: async (address: string) => address }),
        write: ({ getAddress }) => ({ getAddress: () => getAddress() }),
      }),
    )
    const client = readOnly.withSigner(createWallet().wallet)

    // @ts-expect-error there is no default without a signer
    expect(await readOnly.account.getAddress()).toBeUndefined()
    expect(await client.account.getAddress()).toBe(PRIMARY)
  })
})
