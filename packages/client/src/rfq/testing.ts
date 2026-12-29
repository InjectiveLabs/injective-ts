import { vi, expect } from 'vitest'
import { recoverTypedDataAddress } from 'viem'
import { MsgExec } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { Query as WasmQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/query_pb'
import { InjectiveRfqGwRPC } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_gw_rpc_pb'
import { Query as AuthzQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/query_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  InjectiveRfqRPC,
  TakerStreamResponse,
  TakerStreamStreamingRequest,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_rfq_rpc_pb'
import { autosign } from '../autosign/index.js'
import { rfq, rfqSessionGrants } from './index.js'
import { createClient } from '../client/createClient.js'
import { fail, createGrpcWebFetch } from '../client/testing.js'
import { ethToInjective, injectiveToEth } from '../encoding/index.js'
import {
  HEIGHT,
  PRIMARY,
  MSG_EXEC,
  createNode,
  createWallet,
  EXECUTE_COMPAT,
} from '../client/fakeNode.js'
import type { RpcHandler } from '../actions/testing.js'
import type { AutosignOptions } from '../autosign/index.js'
import type { RpcHandlers, StreamHandler } from '../client/testing.js'
import type { RfqConfig, RfqFeature, RfqWebSocketConstructor } from './index.js'

export const RFQ_CONTRACT = 'inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk'
export const SIG_AUTH = 'inj1rektxpyh40cz8qdcgstwgq89lhts6dy849pn6e'
export const MARKET = `0x${'9b'.repeat(32)}`
export const OTHER_MARKET = `0x${'7a'.repeat(32)}`
export const MAKER = 'inj1qudwd0xh0338e6jwj73uh7cypj257vp5kvcvxp'
export const RELAYER = 'inj1awx03zmnnlsjuvp7x8ac3lphw50p0nea6p2584'

const GATEWAY = 'https://testnet.rfq.gateway.injective.network'
const SERVICE = 'https://testnet.rfq.injective.network'

export const LONG = {
  marketId: MARKET,
  direction: 'long',
  quantity: '10',
  margin: '50',
  worstPrice: '25.5',
} as const

const toJson = (bytes: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(bytes))

const HEADER_LENGTH = 5

const encodeFrame = (flag: number, payload: Uint8Array): ArrayBuffer => {
  const frame = new Uint8Array(HEADER_LENGTH + payload.length)

  frame[0] = flag
  new DataView(frame.buffer).setUint32(1, payload.length)
  frame.set(payload, HEADER_LENGTH)

  return frame.buffer
}

type Listener = (event: any) => void

export type FakeConnection = {
  readonly url: URL
  readonly sent: TakerStreamStreamingRequest[]
  readonly isClosed: () => boolean
  send(messages: readonly object[], chunkSize?: number): void
  sendTrailer(text: string): void
  drop(): void
}

export type StreamServer = {
  readonly onConnect?: (connection: FakeConnection) => void
  readonly onMessage?: (
    message: TakerStreamStreamingRequest,
    connection: FakeConnection,
  ) => void
}

const createStreamServer = ({ onConnect, onMessage }: StreamServer = {}) => {
  const connections: FakeConnection[] = []

  class FakeWebSocket {
    binaryType = ''
    readonly #connection: FakeConnection
    readonly #listeners: Record<string, Listener[]> = {}
    #isClosed = false

    constructor(url: string, protocol: string) {
      expect(protocol).toBe('grpc-ws')

      const deliver = (data: ArrayBuffer) =>
        queueMicrotask(() => this.#emit('message', { data }))

      this.#connection = {
        sent: [],
        url: new URL(url),
        isClosed: () => this.#isClosed,
        drop: () => this.#emit('close', {}),
        sendTrailer: (text) =>
          deliver(encodeFrame(0x80, new TextEncoder().encode(text))),
        send: (messages, chunkSize = Infinity) => {
          const bytes = Buffer.concat(
            messages.map((message) =>
              Buffer.from(
                encodeFrame(
                  0,
                  TakerStreamResponse.toBinary(
                    TakerStreamResponse.create(message),
                  ),
                ),
              ),
            ),
          )

          for (let start = 0; start < bytes.length; start += chunkSize) {
            deliver(
              new Uint8Array(bytes.subarray(start, start + chunkSize)).buffer,
            )
          }
        },
      }
      connections.push(this.#connection)
      queueMicrotask(() => {
        this.#emit('open', {})
        onConnect?.(this.#connection)
      })
    }

    addEventListener(type: string, listener: Listener) {
      ;(this.#listeners[type] ??= []).push(listener)
    }

    send(data: ArrayBuffer) {
      const message = TakerStreamStreamingRequest.fromBinary(
        new Uint8Array(data, HEADER_LENGTH),
      )

      if (message.messageType === 'ping') {
        return
      }

      this.#connection.sent.push(message)
      queueMicrotask(() => onMessage?.(message, this.#connection))
    }

    close() {
      this.#isClosed = true
    }

    #emit(type: string, event: object) {
      if (!this.#isClosed) {
        this.#listeners[type]?.forEach((listener) => listener(event))
      }
    }
  }

  const webSocket: RfqWebSocketConstructor = FakeWebSocket

  return { webSocket, connections }
}

type ContractCall = { readonly contract: string; readonly msg: any }

const toDomain = (evmChainId: bigint) => ({
  name: 'RFQ',
  version: '1',
  chainId: evmChainId,
  verifyingContract: injectiveToEth(RFQ_CONTRACT),
})

const field = (type: string, name: string) => ({ type, name })

const INTENT_TYPES = {
  SignedTakerIntent: [
    field('uint8', 'version'),
    field('uint64', 'evmChainId'),
    field('address', 'taker'),
    field('uint64', 'epoch'),
    field('uint64', 'rfqId'),
    field('uint64', 'takerNonceTimeWindowMs'),
    field('string', 'marketId'),
    field('uint32', 'subaccountNonce'),
    field('uint64', 'laneVersion'),
    field('uint64', 'deadlineMs'),
    field('uint8', 'direction'),
    field('string', 'quantity'),
    field('string', 'margin'),
    field('string', 'worstPrice'),
    field('string', 'minTotalFillQuantity'),
    field('uint8', 'triggerKind'),
    field('string', 'triggerPrice'),
    field('uint8', 'unfilledActionKind'),
    field('string', 'unfilledActionPrice'),
    field('string', 'cid'),
    field('address', 'allowedRelayer'),
  ],
}

const REQUEST_TYPES = {
  SignedRfqRequest: [
    field('uint8', 'schemaVersion'),
    field('uint64', 'evmChainId'),
    field('address', 'taker'),
    field('bytes32', 'requestId'),
    field('uint64', 'createdAtMs'),
    field('uint64', 'deadlineMs'),
    field('string', 'marketId'),
    field('uint32', 'subaccountNonce'),
    field('uint8', 'direction'),
    field('string', 'quantity'),
    field('string', 'margin'),
    field('string', 'worstPrice'),
    field('string', 'minTotalFillQuantity'),
    field('string', 'cid'),
    field('address', 'allowedRelayer'),
    field('string', 'maxFeeRate'),
    field('string', 'maxTotalTakerFunds'),
  ],
}

const toDirectionKind = (direction: string) => (direction === 'long' ? 0 : 1)

const recoverIntentSigner = async ({ order, signature, evmChainId }: any) =>
  ethToInjective(
    await recoverTypedDataAddress({
      signature,
      domain: toDomain(evmChainId),
      types: INTENT_TYPES,
      primaryType: 'SignedTakerIntent',
      message: {
        ...order,
        evmChainId,
        taker: injectiveToEth(order.taker),
        direction: toDirectionKind(order.direction),
        triggerKind: order.triggerType === 'mark_price_gte' ? 1 : 2,
        unfilledActionKind: 0,
        unfilledActionPrice: '0',
        allowedRelayer: `0x${'0'.repeat(40)}`,
      },
    }),
  )

export const recoverRequestSigner = async ({
  signedRequest,
  takerSignature,
}: any) =>
  ethToInjective(
    await recoverTypedDataAddress({
      signature: takerSignature,
      domain: toDomain(signedRequest.evmChainId),
      types: REQUEST_TYPES,
      primaryType: 'SignedRfqRequest',
      message: {
        ...signedRequest,
        taker: injectiveToEth(signedRequest.taker),
        direction: toDirectionKind(signedRequest.direction),
        maxFeeRate: signedRequest.maxFeeRate || '0',
        allowedRelayer: injectiveToEth(signedRequest.allowedRelayer),
        maxTotalTakerFunds: signedRequest.maxTotalTakerFunds || '0',
      },
    }),
  )

export const toEvent = (type: string, attributes: Record<string, string>) => ({
  type,
  attributes: Object.entries(attributes).map(([key, value]) => ({
    key,
    value,
    index: true,
  })),
})

export const createFillEvent = (attributes: Record<string, string> = {}) =>
  toEvent('wasm-rfq-accept-quote', {
    _contract_address: RFQ_CONTRACT,
    rfq_id: '1764590000000',
    market_id: MARKET,
    taker: PRIMARY,
    direction: 'Long',
    quantity: '"10"',
    margin: '"50"',
    worst_price: '"25.5"',
    quotes: JSON.stringify([{ maker: MAKER, price: '25', quantity: '10' }]),
    results: JSON.stringify([{ maker: MAKER, q: '10', m: '50' }]),
    unfilled_action: 'null',
    fallback_quantity: '"0"',
    fallback_order_quantity: '"0"',
    cid: 'null',
    ...attributes,
  })

type Settings = {
  readonly server?: StreamServer
  readonly config?: RfqConfig
  readonly handlers?: RpcHandlers
  readonly broadcasts?: RpcHandler[]
  readonly streams?: Record<string, StreamHandler>
}

export const createWorld = ({
  server,
  config,
  streams,
  handlers = {},
  broadcasts = [],
}: Settings = {}) => {
  const node = createNode()
  const primary = createWallet()
  const stream = createStreamServer(server)
  const lane = { epoch: 7, laneVersion: 5 }
  const orders: any[] = []
  const calls: string[] = []
  const events = new Map<string, object[]>()
  const delegations = new Map<string, string | null>()

  const readContractCalls = (): ContractCall[] =>
    node.accepted.flatMap(({ msgs }) =>
      msgs
        .flatMap((msg) =>
          msg.typeUrl === MSG_EXEC ? MsgExec.fromBinary(msg.value).msgs : msg,
        )
        .filter(({ typeUrl }) => typeUrl === EXECUTE_COMPAT)
        .map(({ value }) => {
          const { contract, msg } = MsgExecuteContractCompat.fromBinary(value)

          return { contract, msg: JSON.parse(msg) }
        }),
    )

  let executed = 0
  const runContracts = () => {
    const pending = readContractCalls().slice(executed)

    executed += pending.length

    for (const { contract, msg } of pending) {
      if (contract === SIG_AUTH && msg.authorize) {
        const { scope, delegate, expires_at: end } = msg.authorize

        expect(scope.consumer).toBe(RFQ_CONTRACT)
        delegations.set(`${delegate} ${scope.action_id}`, end)
      }

      if (contract === SIG_AUTH && msg.revoke) {
        const { scope, delegate } = msg.revoke

        expect(scope.consumer).toBe(RFQ_CONTRACT)
        delegations.delete(`${delegate} ${scope.action_id}`)
      }

      if (contract === RFQ_CONTRACT && msg.accept_quote) {
        events.set(node.last().hash, [
          createFillEvent({ rfq_id: String(msg.accept_quote.rfq_id) }),
        ])
      }

      if (msg.cancel_intent_lane) {
        lane.laneVersion++
        orders
          .filter(
            ({ status, subaccountNonce = 0 }) =>
              status === 'pending_trigger' &&
              subaccountNonce === msg.cancel_intent_lane.subaccount_nonce,
          )
          .forEach((order) => (order.status = 'cancelled'))
        events.set(node.last().hash, [
          toEvent('wasm-rfq-cancel-intent-lane', {
            _contract_address: RFQ_CONTRACT,
            taker: PRIMARY,
            market_id: msg.cancel_intent_lane.market_id,
            subaccount_nonce: String(msg.cancel_intent_lane.subaccount_nonce),
            lane_version: String(lane.laneVersion),
          }),
        ])
      }
    }
  }

  const answers: RpcHandlers = {
    BroadcastTx: (request) => broadcasts.shift()!(request),
    SmartContractState: ({ address, queryData }) => {
      const query = toJson(queryData)
      const read = () => {
        if (query.taker_intent_state) {
          expect(address).toBe(RFQ_CONTRACT)

          return { epoch: lane.epoch, lane_version: lane.laneVersion }
        }

        expect(address).toBe(SIG_AUTH)

        const { scope, delegate, principal } = query.get_authorization_state
        const end =
          principal === PRIMARY
            ? delegations.get(`${delegate} ${scope.action_id}`)
            : undefined

        return {
          generation: 1,
          principal_epoch: 0,
          active: end !== undefined,
          expires_at: end ?? null,
        }
      }

      return { data: Buffer.from(JSON.stringify(read())) }
    },
    Grants: ({ granter, grantee }) => ({
      grants: [...node.grants.values()].filter(
        (grant) => grant.granter === granter && grant.grantee === grantee,
      ),
    }),
    GetTx: ({ hash }) => {
      runContracts()

      return {
        txResponse: {
          txhash: hash,
          height: HEIGHT,
          events: events.get(hash) ?? [],
        },
      }
    },
    ListConditionalOrders: ({ status, marketId, requestAddress }) => ({
      next: [],
      orders: orders.filter(
        (order) =>
          order.requestAddress === requestAddress &&
          (!marketId || order.marketId === marketId) &&
          (status.length === 0 || status.includes(order.status)),
      ),
    }),
    CreateConditionalOrder: async (request) => {
      const { order } = request

      if (
        order.epoch !== BigInt(lane.epoch) ||
        order.laneVersion !== BigInt(lane.laneVersion)
      ) {
        return fail(3, 'stale lane version')(request)
      }

      // One for each account, market and trigger, whatever the subaccount.
      if (
        orders.some(
          ({ status, marketId, triggerType }) =>
            status === 'pending_trigger' &&
            marketId === order.marketId &&
            triggerType === order.triggerType,
        )
      ) {
        return fail(6, 'conditional order already exists')(request)
      }

      const created = createTpSlOrder({
        subaccountNonce: order.subaccountNonce,
        rfqId: order.rfqId,
        marketId: order.marketId,
        quantity: order.quantity,
        direction: order.direction,
        worstPrice: order.worstPrice,
        expiresAt: order.deadlineMs,
        triggerType: order.triggerType,
        triggerPrice: order.triggerPrice,
        signedBy: await recoverIntentSigner(request),
        minTotalFillQuantity: order.minTotalFillQuantity,
      })

      orders.push(created)

      return { order: created }
    },
    GetSignedRfqConfig: () => ({
      maxTtlMs: 30_000n,
      maxQuoteWaitMs: 5_000n,
      allowedRelayer: RELAYER,
      contractAddress: RFQ_CONTRACT,
      evmChainIds: [11155111n, 1439n],
    }),
  }

  const createFetch = (endpoint: string, services: any[]) =>
    createGrpcWebFetch({
      endpoint,
      streams,
      services,
      onCall: (method) => calls.push(method),
      handlers: Object.fromEntries(Object.entries({ ...answers, ...handlers })),
    })
  const chainFetch = createFetch(node.endpoint, [
    WasmQuery,
    AuthzQuery,
    TxService,
  ])
  const servers = new Map([
    [GATEWAY, createFetch(GATEWAY, [InjectiveRfqGwRPC])],
    [SERVICE, createFetch(SERVICE, [InjectiveRfqRPC])],
  ])
  const fetch: typeof globalThis.fetch = (input, init) => {
    const { origin, pathname } = new URL(String(input))
    const ownFetch = servers.get(origin)

    if (ownFetch) {
      return ownFetch(input, init)
    }

    return /\/(?:SmartContractState|Grants|GetTx)$/.test(pathname) ||
      (pathname.endsWith('/BroadcastTx') && broadcasts.length > 0)
      ? chainFetch(input, init)
      : node.fetch(input, init)
  }

  const reader = createClient({ ...node.options, fetch }).extend(
    rfq({ webSocket: stream.webSocket, ...config }),
  )
  const client = reader.withSigner(primary.wallet)

  return {
    lane,
    calls,
    client,
    orders,
    reader,
    primary,
    delegations,
    accepted: node.accepted,
    last: node.last,
    connections: stream.connections,
    runContracts,
    readContractCalls,
    connectSession: async ({
      features = ['tpSl', 'signedTrade'] as const,
      ...options
    }: Partial<AutosignOptions> & {
      readonly features?: readonly RfqFeature[]
    } = {}) => {
      const session = client.extend(
        autosign({ grants: rfqSessionGrants, ...options }),
      )
      const { sessionAddress } = await session.autosign.setup()

      if (features.length > 0) {
        await session.tx.send(
          await session.rfq.prepareSetup({ features, sessionAddress }),
          { signWith: 'wallet' },
        )
      }

      runContracts()
      primary.signTypedData.mockClear()

      return { client: session, sessionAddress }
    },
    grantTrading: async () => {
      await client.tx.send(
        await client.rfq.prepareSetup({ features: ['trade'] }),
      )
      primary.signTypedData.mockClear()
    },
  }
}

export const createTpSlOrder = (fields: object = {}) => ({
  rfqId: 1764590000000n,
  marketId: MARKET,
  direction: 'short',
  margin: '0',
  quantity: '10',
  worstPrice: '29',
  requestAddress: PRIMARY,
  triggerPrice: '30',
  status: 'pending_trigger',
  createdAt: 1764590000000n,
  updatedAt: 1764590001000n,
  expiresAt: 1772366000000n,
  triggerType: 'mark_price_gte',
  minTotalFillQuantity: '1',
  ...fields,
})

export const createQuote = (fields: object = {}) => ({
  rfqId: 11n,
  maker: MAKER,
  taker: PRIMARY,
  price: '25',
  margin: '60',
  quantity: '10',
  signMode: 'v2',
  marketId: MARKET,
  evmChainId: 1439n,
  minFillQuantity: '1',
  takerDirection: 'long',
  contractAddress: RFQ_CONTRACT,
  signature: `0x${'ab'.repeat(65)}`,
  expiry: { timestamp: 1798546858652n, height: 0n },
  ...fields,
})

export const settle = async <T>(work: Promise<T>): Promise<T> => {
  let isSettled = false
  const finish = () => {
    isSettled = true
  }

  work.then(finish, finish)

  while (!isSettled) {
    await vi.advanceTimersByTimeAsync(50)
  }

  return work
}

export { fail }
