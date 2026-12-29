import { fromPrivateKey } from '@injectivelabs/client/local'
import { it, vi, expect, describe, afterEach } from 'vitest'
import {
  TxRaw,
  TxBody,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { ExtensionOptionsWeb3Tx } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/tx_ext_pb'
import {
  TradeError,
  NoQuotesError,
  RfqRefusedError,
  QuotesExpiredError,
  isDefinitelyNotExecuted,
} from '@injectivelabs/client/rfq'
import {
  ChainError,
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
  UnexpectedResponseError,
} from '@injectivelabs/client'
import { catchError } from '../actions/testing.js'
import { recoverPubKey } from '../encoding/signature.js'
import { fail, LONG, MAKER, createWorld, OTHER_MARKET } from './testing.js'
import {
  FEE_PAYER,
  OTHER_PAYER,
  createGateway,
  PAYER_ACCOUNT_NUMBER,
} from './fakeGateway.js'
import {
  hashTypedData,
  computeTxHash,
  ethToInjective,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import {
  HEIGHT,
  PRIMARY,
  MSG_SEND,
  PRIVATE_KEY,
  isSignedByWallet,
  isSignedDirectly,
} from '../client/fakeNode.js'
import type { RpcHandler } from '../actions/testing.js'
import type { RpcHandlers } from '../client/testing.js'
import type { Draft, GatewaySettings } from './fakeGateway.js'

const STRANGER = ethToInjective(`0x${'77'.repeat(20)}`)
const { pubKey: PRIMARY_PUB_KEY } =
  await fromPrivateKey(PRIVATE_KEY).getAccount()

type DeskSettings = GatewaySettings & {
  readonly handlers?: RpcHandlers
}

const createDesk = ({ handlers, ...settings }: DeskSettings = {}) => {
  const gateway = createGateway(settings)
  const broadcasts: RpcHandler[] = []
  const world = createWorld({
    broadcasts,
    handlers: { ...gateway.handlers, ...handlers },
  })

  return { ...world, broadcasts, requests: gateway.requests }
}

type Desk = ReturnType<typeof createDesk>

type Way = {
  readonly name: string
  readonly method: string
  readonly connect: (desk: Desk) => Promise<{
    readonly client: Desk['client']
    readonly countSignatures: () => number
  }>
}

const connectWallet = async (desk: Desk, wallet: any, method: string) => {
  const sign = vi.spyOn(wallet, method)

  return {
    client: desk.reader.withSigner(wallet),
    countSignatures: () => sign.mock.calls.length,
  }
}

const SESSION: Way = {
  name: 'a session',
  method: 'PrepareAutoSign',
  connect: async (desk) => {
    const { client } = await desk.connectSession({ features: ['trade'] })
    const before = desk.accepted.length

    return {
      client: client as unknown as Desk['client'],
      countSignatures: () => desk.accepted.length - before,
    }
  },
}

const WALLET: Way = {
  name: 'an EVM wallet',
  method: 'PrepareEip712',
  connect: (desk) =>
    connectWallet(
      desk,
      fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }),
      'signTypedData',
    ),
}

const WALLET_V1: Way = {
  name: 'an EVM wallet with V1',
  method: 'PrepareEip712',
  connect: (desk) =>
    connectWallet(
      desk,
      fromPrivateKey(PRIVATE_KEY, { mode: 'eip712', eip712Version: 'v1' }),
      'signTypedData',
    ),
}

const COSMOS_WALLET: Way = {
  name: 'a Cosmos wallet',
  method: 'Prepare',
  connect: (desk) =>
    connectWallet(desk, fromPrivateKey(PRIVATE_KEY), 'signDirect'),
}

const WAYS = [SESSION, WALLET, WALLET_V1, COSMOS_WALLET]
const DIRECT_WAYS = [SESSION, COSMOS_WALLET]
const TYPED_DATA_WAYS = [WALLET, WALLET_V1]

const mismatch =
  (expected: bigint, got: bigint): RpcHandler =>
  () => ({
    txResponse: {
      code: 32,
      codespace: 'sdk',
      rawLog: `account sequence mismatch, expected ${expected}, got ${got}: incorrect account sequence`,
    },
  })

const MISMATCH_TEXT = 'account sequence mismatch, expected 1000, got 0'

const tradeWith = async (
  way: Way,
  settings: DeskSettings,
  order: any = LONG,
) => {
  const desk = createDesk(settings)
  const { client, countSignatures } = await way.connect(desk)
  const sent = desk.accepted.length
  const error = await catchError(() => client.rfq.trade(order))

  return {
    error,
    countSignatures,
    countSent: () => desk.accepted.length - sent,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('trade', () => {
  it.each(WAYS)('resolves with the fills, signed by $name', async (way) => {
    const desk = createDesk()
    const { client } = await way.connect(desk)

    const result = await client.rfq.trade(LONG)

    expect(result).toMatchObject({
      taker: PRIMARY,
      averagePrice: '25',
      filledQuantity: '10',
      unfilledQuantity: '0',
      txHash: desk.last().hash,
      fills: [{ maker: MAKER, price: '25', quantity: '10' }],
      receipt: { code: 0, height: HEIGHT, txHash: desk.last().hash },
    })
    expect(desk.calls.filter((call) => call.startsWith('Prepare'))).toEqual([
      way.method,
    ])
    expect(desk.readContractCalls().at(-1)!.msg.accept_quote).toMatchObject({
      margin: '50',
      quantity: '10',
      direction: 'long',
      worst_price: '25.5',
      rfq_id: Number(result.rfqId),
    })
  })

  it.each(DIRECT_WAYS)('sends what $name signed directly', async (way) => {
    const desk = createDesk()
    const { client } = await way.connect(desk)

    await client.rfq.trade(LONG, { memo: 'hello' })

    expect(isSignedDirectly(desk.last())).toBe(true)
    expect(TxBody.fromBinary(desk.last().bodyBytes)).toMatchObject({
      memo: 'hello',
      timeoutHeight: HEIGHT + 120n,
    })
  })

  it('sends typed data with the signature of the fee payer', async () => {
    const desk = createDesk()

    await desk.client.rfq.trade(LONG)

    expect(isSignedByWallet(desk.last(), desk.primary)).toBe(true)

    const { extensionOptions } = TxBody.fromBinary(desk.last().bodyBytes)
    const { feePayer, feePayerSig, typedDataChainID } =
      ExtensionOptionsWeb3Tx.fromBinary(extensionOptions[0]!.value)
    const signed = desk.primary.signTypedData.mock.lastCall![0]

    expect(feePayer).toBe(FEE_PAYER.address)
    expect(typedDataChainID).toBe(BigInt(signed.domain.chainId as number))
    expect(
      pubKeyToInjectiveAddress(
        recoverPubKey(
          hashTypedData(signed),
          `0x${Buffer.from(feePayerSig).toString('hex')}`,
        ),
      ),
    ).toBe(FEE_PAYER.address)
  })

  it('asks for the whole order', async () => {
    const desk = createDesk()

    await desk.client.rfq.trade(
      {
        cid: 'mine',
        quantity: '10.50',
        reduceOnly: true,
        subaccountNonce: 3,
        direction: 'short',
        worstPrice: '25.5',
        marketId: LONG.marketId,
        unfilledAction: { type: 'limit', price: '26.0' },
      },
      { quotesWaitMs: 300 },
    )

    expect(desk.requests).toMatchObject([
      {
        cid: 'mine',
        margin: '0',
        quantity: '10.5',
        direction: 'short',
        subaccountNonce: 3,
        takerAddress: PRIMARY,
        quotesWaitTimeMs: 300n,
        unfilledAction: { limit: { price: '26' } },
      },
    ])
    expect(desk.readContractCalls().at(-1)!.msg.accept_quote).toMatchObject({
      cid: 'mine',
      margin: '0',
      subaccount_nonce: 3,
      unfilled_action: { limit: { price: '26' } },
    })
  })

  it('waits for the block later with `confirm: broadcast`', async () => {
    const desk = createDesk()

    const { txHash, waitForInclusion } = await desk.client.rfq.trade(LONG, {
      confirm: 'broadcast',
    })

    expect(txHash).toBe(desk.last().hash)
    expect(desk.calls).not.toContain('GetTx')
    await expect(waitForInclusion()).resolves.toMatchObject({
      txHash,
      filledQuantity: '10',
      receipt: { height: HEIGHT },
    })
  })

  it('uses each sequence once when trades run at the same time', async () => {
    const desk = createDesk()

    await Promise.all([
      desk.client.rfq.trade(LONG),
      desk.client.rfq.trade(LONG),
    ])

    expect(desk.accepted.map(({ sequence }) => sequence)).toEqual([0n, 1n])
  })
})

describe('who signs', () => {
  it('asks the wallet with `signWith: wallet`', async () => {
    const desk = createDesk()
    const { client } = await desk.connectSession({ features: ['trade'] })

    await client.rfq.trade(LONG, { signWith: 'wallet' })

    expect(isSignedByWallet(desk.last(), desk.primary)).toBe(true)
  })

  it('falls back to the wallet when the session has no grant', async () => {
    const desk = createDesk()
    const { client } = await desk.connectSession({
      features: [],
      grants: [{ authorization: { type: 'generic', msgTypeUrl: MSG_SEND } }],
    })

    await client.rfq.trade(LONG)

    expect(isSignedByWallet(desk.last(), desk.primary)).toBe(true)
  })

  it('does not fall back with `onIneligible: throw`', async () => {
    const desk = createDesk()
    const { client } = await desk.connectSession({
      features: [],
      grants: [{ authorization: { type: 'generic', msgTypeUrl: MSG_SEND } }],
      onIneligible: 'throw',
    })

    const error = await catchError(() => client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(AutosignIneligibleError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect(desk.requests).toHaveLength(0)
  })

  it('refuses a wallet that signs Amino', async () => {
    const desk = createDesk()
    const wallet = fromPrivateKey(PRIVATE_KEY)
    const client = desk.reader.withSigner({
      type: 'cosmos-amino',
      getAccount: () => wallet.getAccount(),
      signAmino: () => Promise.reject(new Error('asked')),
    } as any)

    const error = await catchError(() => client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(ValidationError)
    expect(desk.requests).toHaveLength(0)
  })

  it('sends nothing when the wallet changed the fee', async () => {
    const desk = createDesk()
    const wallet = fromPrivateKey(PRIVATE_KEY)
    const client = desk.reader.withSigner({
      type: 'cosmos-direct',
      getAccount: () => wallet.getAccount(),
      signDirect: async (address: string, doc: any) =>
        wallet.signDirect(address, {
          ...doc,
          authInfoBytes: doc.authInfoBytes.slice(0, -2),
        }),
    } as any)

    const error = await catchError(() => client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(SignerError)
    expect(desk.accepted).toHaveLength(0)
  })

  it('sends nothing when the wallet rejects', async () => {
    const desk = createDesk()

    desk.primary.signTypedData.mockRejectedValue(
      Object.assign(new Error('User rejected the request'), { code: 4001 }),
    )

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(UserRejectedError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect(desk.accepted).toHaveLength(0)
  })
})

describe('a prepared transaction that is not the one asked for', () => {
  const quote = (change: (accept: Record<string, any>) => void) => ({
    tamper: ({ call }: Draft) => change(call.accept_quote),
  })
  const draft = (tamper: (draft: Draft) => void) => ({ tamper })

  const TAMPERED: Record<string, GatewaySettings> = {
    'another market': quote((accept) => (accept.market_id = OTHER_MARKET)),
    'another direction': quote((accept) => (accept.direction = 'short')),
    'another quantity': quote((accept) => (accept.quantity = '100')),
    'another margin': quote((accept) => (accept.margin = '500')),
    'another worst price': quote((accept) => (accept.worst_price = '99')),
    'an unfilled action': quote(
      (accept) => (accept.unfilled_action = { market: {} }),
    ),
    'another subaccount': quote((accept) => (accept.subaccount_nonce = 1)),
    'a cid': quote((accept) => (accept.cid = 'other')),
    'a field that nobody asked for': quote(
      (accept) => (accept.taker_nonce_time_window_ms = 1),
    ),
    'no quotes': quote((accept) => (accept.quotes = [])),
    'another contract call': draft(({ call }) => {
      call.withdraw = call.accept_quote
      delete call.accept_quote
    }),
    'a second contract call': draft(({ call }) => (call.withdraw = {})),
    'another taker': draft((tx) => (tx.taker = STRANGER)),
    'another contract': draft((tx) => (tx.contract = STRANGER)),
    funds: draft((tx) => (tx.funds = '1000inj')),
    'another memo': draft((tx) => (tx.memo = 'other')),
    'no timeout height': draft((tx) => (tx.timeoutHeight = 0n)),
    'another sequence': draft((tx) => (tx.sequence += 1n)),
    'a second message': draft((tx) => (tx.extraMsg = true)),
    'another fee payer than it says': draft(
      (tx) => (tx.feePayer = OTHER_PAYER.address),
    ),
    'the taker as the fee payer': draft(
      (tx) =>
        (tx.payer = {
          ...tx.payer,
          privateKey: PRIVATE_KEY,
          address: PRIMARY,
          pubKey: PRIMARY_PUB_KEY,
        }),
    ),
  }

  const DIRECT_ONLY: Record<string, GatewaySettings> = {
    'a fee granter': draft((tx) => (tx.granter = STRANGER)),
    'the key of somebody else': draft((tx) => (tx.pubKey = OTHER_PAYER.pubKey)),
    'an extension option': draft((tx) => (tx.nonCriticalExtension = true)),
    'bytes that are no transaction': {
      tamperResponse: (response) => (response.tx = new Uint8Array([1, 2, 3])),
    },
    'no signature of the fee payer': {
      tamperResponse: (response) => {
        const tx = TxRaw.fromBinary(response.tx)

        response.tx = TxRaw.toBinary({ ...tx, signatures: [] })
      },
    },
  }

  const TYPED_DATA_ONLY: Record<string, GatewaySettings> = {
    'another account number': draft((tx) => (tx.accountNumber += 1n)),
    'another chain': draft((tx) => (tx.chainId = 'injective-1')),
    'another domain name': {
      tamperTypedData: ({ domain }) => (domain.name = 'Other'),
    },
    'another domain chain id': {
      tamperTypedData: ({ domain }) => (domain.chainId = '0x1'),
    },
    'another verifying contract': {
      tamperTypedData: ({ domain }) =>
        (domain.verifyingContract = `0x${'11'.repeat(20)}`),
    },
    'other types': {
      tamperTypedData: ({ types }) => types.Tx!.reverse(),
    },
    'data that is no JSON': {
      tamperResponse: (response) => (response.data = 'nope'),
    },
    'a signature of somebody else': {
      tamperResponse: (response) =>
        (response.feePayerSig = `0x${'11'.repeat(64)}00`),
    },
  }

  const cases = (ways: readonly Way[], tampered: typeof TAMPERED) =>
    ways.flatMap((way) =>
      Object.entries(tampered).map(
        ([what, settings]) => [what, way.name, way, settings] as const,
      ),
    )

  it.each([
    ...cases(WAYS, TAMPERED),
    ...cases(DIRECT_WAYS, DIRECT_ONLY),
    ...cases(TYPED_DATA_WAYS, TYPED_DATA_ONLY),
  ])(
    'is refused with %s, before %s signs',
    async (_what, _who, way, settings) => {
      const { error, countSent, countSignatures } = await tradeWith(
        way,
        settings,
      )

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(TradeError.isError(error)).toBe(true)
      expect(countSignatures()).toBe(0)
      expect(countSent()).toBe(0)
    },
  )

  it('is refused when a session would pay the fee', async () => {
    const { error, countSent } = await tradeWith(SESSION, {
      tamper: (tx) => {
        tx.payer = {
          ...tx.payer,
          pubKey: tx.pubKey,
          address: pubKeyToInjectiveAddress(tx.pubKey),
        }
      },
    })

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(countSent()).toBe(0)
  })

  it('is refused for another session', async () => {
    const { error, countSent } = await tradeWith(SESSION, {
      tamper: (tx) => (tx.grantee = STRANGER),
    })

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(countSent()).toBe(0)
  })

  it.each([
    ['another limit price', { limit: { price: '99' } }],
    ['a market order instead', { market: {} }],
    ['none', undefined],
  ])(
    'is refused with an unfilled action that has %s',
    async (_what, action) => {
      const { error } = await tradeWith(
        WALLET,
        quote((accept) => (accept.unfilled_action = action)),
        { ...LONG, unfilledAction: { type: 'limit', price: '25' } },
      )

      expect(error).toBeInstanceOf(UnexpectedResponseError)
    },
  )
})

describe('when the node refuses a sequence', () => {
  it.each(WAYS)('prepares and signs once more with $name', async (way) => {
    const desk = createDesk()
    const { client } = await way.connect(desk)
    const sequence = way === SESSION ? 0n : BigInt(desk.accepted.length)

    desk.broadcasts.push(mismatch(sequence, sequence))

    const { filledQuantity } = await client.rfq.trade(LONG)
    const [first, second] = desk.requests

    expect(filledQuantity).toBe('10')
    expect(desk.requests).toHaveLength(2)
    expect(second.clientId).not.toBe(first.clientId)
    expect(desk.broadcasts).toHaveLength(0)
  })

  it.each(DIRECT_WAYS)(
    'tells the server the sequence of its fee payer, with $name',
    async (way) => {
      const desk = createDesk()
      const { client } = await way.connect(desk)

      desk.broadcasts.push(mismatch(41n, 40n))
      await client.rfq.trade(LONG)

      const [first, second] = desk.requests

      expect(first.feePayerAccountSequence).toBe(0n)
      expect(second).toMatchObject({
        feePayerAccountSequence: 41n,
        feePayerAccountNumber: PAYER_ACCOUNT_NUMBER,
      })
      expect(second.takerAccountSequence).toBe(first.takerAccountSequence)
      expect(second.autosignAccountSequence).toBe(first.autosignAccountSequence)
    },
  )

  it('gives up after the second refusal', async () => {
    const desk = createDesk()

    desk.broadcasts.push(mismatch(5n, 0n), mismatch(6n, 5n))

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(SequenceMismatchError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect(desk.requests).toHaveLength(2)
    expect(desk.primary.signTypedData).toHaveBeenCalledTimes(2)
  })

  it('checks the second preparation as well', async () => {
    let count = 0
    const desk = createDesk({
      tamper: ({ call }) => {
        if (++count === 2) {
          call.accept_quote.quantity = '100'
        }
      },
    })

    desk.broadcasts.push(mismatch(0n, 0n))

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(desk.primary.signTypedData).toHaveBeenCalledTimes(1)
    expect(desk.accepted).toHaveLength(0)
  })
})

describe('when the outcome is unclear', () => {
  const captureHash = (then: RpcHandler) => {
    const hashes: string[] = []
    const handler: RpcHandler = (request) => {
      hashes.push(computeTxHash(request.txBytes))

      return then(request)
    }

    return { hashes, handler }
  }

  it.each(WAYS)('has the hash after a lost answer, with $name', async (way) => {
    const desk = createDesk()
    const { client } = await way.connect(desk)
    const { hashes, handler } = captureHash(fail(14, 'connection lost'))

    desk.broadcasts.push(handler)

    const error = await catchError(() => client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: hashes[0] })
    expect(isDefinitelyNotExecuted(error)).toBe(false)
    expect(desk.requests).toHaveLength(1)
  })

  it('has the hash when it is aborted while it is sent', async () => {
    const desk = createDesk()
    const controller = new AbortController()
    const { hashes, handler } = captureHash(() => {
      setTimeout(() => controller.abort())

      return new Promise(() => undefined)
    })

    desk.broadcasts.push(handler)

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { signal: controller.signal }),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: hashes[0] })
  })

  it('has the hash when sending it times out', async () => {
    const desk = createDesk()
    const { hashes, handler } = captureHash(() => new Promise(() => undefined))

    desk.broadcasts.push(handler)

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { timeout: 100 }),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: hashes[0] })
  })

  it('has the hash when it is aborted while it waits for the block', async () => {
    const controller = new AbortController()
    const desk = createDesk({
      handlers: {
        GetTx: (request) => {
          controller.abort()

          return fail(5, 'tx not found')(request)
        },
      },
    })

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { signal: controller.signal }),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: desk.last().hash })
  })

  it('has the hash when no block includes it in time', async () => {
    const desk = createDesk({
      handlers: { GetTx: fail(5, 'tx not found') },
    })

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { timeout: 100, pollIntervalMs: 10 }),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: desk.last().hash })
  })

  it.each([
    ['timeout', 0],
    ['pollIntervalMs', 0],
  ])('has the hash when the handle refuses `%s: %i`', async (name, value) => {
    const desk = createDesk()
    const { txHash, waitForInclusion } = await desk.client.rfq.trade(LONG, {
      confirm: 'broadcast',
    })

    const error = await catchError(() => waitForInclusion({ [name]: value }))

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({
      txHash,
      cause: { name: 'ValidationError', issues: [{ path: name }] },
    })
    expect(isDefinitelyNotExecuted(error)).toBe(false)
    await expect(waitForInclusion()).resolves.toMatchObject({ txHash })
  })

  it('does not take a failed lookup for a rejection', async () => {
    const desk = createDesk({ handlers: { GetTx: fail(2, MISMATCH_TEXT) } })
    const { waitForInclusion } = await desk.client.rfq.trade(LONG, {
      confirm: 'broadcast',
    })

    const error = await catchError(() =>
      waitForInclusion({ timeout: 100, pollIntervalMs: 10 }),
    )

    expect(error).toBeInstanceOf(TimeoutError)
    expect(isDefinitelyNotExecuted(error)).toBe(false)
  })

  it('knows from the handle that the trade failed on chain', async () => {
    const desk = createDesk({
      handlers: {
        GetTx: ({ hash }) => ({
          txResponse: { code: 5, txhash: hash, codespace: 'wasm' },
        }),
      },
    })
    const { waitForInclusion } = await desk.client.rfq.trade(LONG, {
      confirm: 'broadcast',
    })

    const error = await catchError(() => waitForInclusion())

    expect(error).toBeInstanceOf(ChainError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
  })

  it.each([
    ['is missing', []],
    [
      'can not be read',
      [
        {
          type: 'wasm-rfq-accept-quote',
          attributes: [
            {
              key: '_contract_address',
              value: 'inj1qw7jk82hjvf79tnjykux6zacuh9gl0z0wl3ruk',
            },
          ],
        },
      ],
    ],
  ])('has the hash when the event of the fills %s', async (_what, events) => {
    const desk = createDesk({
      handlers: {
        GetTx: ({ hash }) => ({
          txResponse: { events, txhash: hash, height: HEIGHT },
        }),
      },
    })

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash: desk.last().hash })
    expect(isDefinitelyNotExecuted(error)).toBe(false)
  })
})

describe('when nothing is sent', () => {
  it('stops when it is aborted while the server collects quotes', async () => {
    const controller = new AbortController()
    const desk = createDesk({
      handlers: {
        PrepareEip712: () => {
          setTimeout(() => controller.abort())

          return new Promise<object>(() => undefined)
        },
      },
    })

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { signal: controller.signal }),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(error).toMatchObject({ code: 'CANCELLED' })
    expect(desk.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('stops when the server takes too long to prepare', async () => {
    const desk = createDesk({
      handlers: { PrepareEip712: () => new Promise<object>(() => undefined) },
    })

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { timeout: 100 }),
    )

    expect(error).toBeInstanceOf(TimeoutError)
    expect(desk.primary.signTypedData).not.toHaveBeenCalled()
  })

  it('does not send what was signed after it was aborted', async () => {
    const desk = createDesk()
    const controller = new AbortController()
    const unspied = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

    desk.primary.signTypedData.mockImplementation(async (typedData) => {
      controller.abort()

      return unspied.signTypedData(typedData)
    })

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { signal: controller.signal }),
    )

    expect(error).toMatchObject({
      code: 'CANCELLED',
      name: 'GrpcTransportError',
    })
    expect(desk.primary.signTypedData).toHaveBeenCalledOnce()
    expect(desk.calls).not.toContain('BroadcastTx')
    expect(desk.accepted).toHaveLength(0)
  })

  const RFQ_ID = `[rfqID: 1798000000001 - taker: ${PRIMARY}]`

  it.each([
    [NoQuotesError, 14, `no quotes received within wait time ${RFQ_ID}`],
    [NoQuotesError, 14, `quotes could not fill requested quantity ${RFQ_ID}`],
    [
      QuotesExpiredError,
      14,
      `all received quotes expired before processing ${RFQ_ID}`,
    ],
    [
      QuotesExpiredError,
      14,
      `request expired while waiting for quotes ${RFQ_ID}`,
    ],
    [RfqRefusedError, 3, 'worst_price is out of band'],
    [RfqRefusedError, 8, 'too many requests'],
    [RfqRefusedError, 13, `failed to prepare transaction ${RFQ_ID}`],
  ])('throws a %o for status %i: %s', async (errorClass, status, message) => {
    const desk = createDesk({
      handlers: { PrepareEip712: fail(status, message) },
    })

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(errorClass)
    expect(error).toMatchObject({ message })
    expect(TradeError.isError(error)).toBe(true)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
    expect(desk.requests).toHaveLength(0)
  })

  it.each(WAYS)(
    'lets the server choose no sequence, with $name',
    async (way) => {
      const handler = vi.fn(fail(2, MISMATCH_TEXT))
      const handlers: Record<string, RpcHandler> = { [way.method]: handler }
      const desk = createDesk({ handlers })
      const { client, countSignatures } = await way.connect(desk)

      const error = await catchError(() => client.rfq.trade(LONG))

      expect(error).toBeInstanceOf(RfqRefusedError)
      expect(error).toMatchObject({ message: MISMATCH_TEXT })
      expect(isDefinitelyNotExecuted(error)).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
      expect(countSignatures()).toBe(0)

      await catchError(() => client.rfq.trade(LONG))

      const [[first], [second]] = handler.mock.calls as any

      for (const key of ['takerAccountSequence', 'autosignAccountSequence']) {
        expect(second.request[key]).toBe(first.request[key])
      }
    },
  )

  it('passes on that the server can not be reached', async () => {
    const desk = createDesk({
      handlers: { PrepareEip712: fail(14, 'connection refused') },
    })

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(TradeError.isError(error)).toBe(true)
  })

  it('knows that a trade that failed on chain did not happen', async () => {
    const desk = createDesk({
      handlers: {
        GetTx: ({ hash }) => ({
          txResponse: {
            code: 5,
            txhash: hash,
            codespace: 'wasm',
            rawLog: 'execute wasm contract failed',
          },
        }),
      },
    })

    const error = await catchError(() => desk.client.rfq.trade(LONG))

    expect(error).toBeInstanceOf(ChainError)
    expect(isDefinitelyNotExecuted(error)).toBe(true)
  })

  it.each([
    ['gas', { limit: 1n }],
    ['timeoutBlocks', 5],
    ['timeoutHeight', 5n],
    ['quotesWaitMs', 5_001],
    ['feeMode', { type: 'direct' }],
  ])('refuses the option `%s`', async (name, value) => {
    const desk = createDesk()

    const error = await catchError(() =>
      desk.client.rfq.trade(LONG, { [name]: value }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ issues: [{ path: name }] })
    expect(desk.requests).toHaveLength(0)
  })
})
