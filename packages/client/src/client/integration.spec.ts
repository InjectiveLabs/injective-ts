import { it, vi, expect, describe } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1'
import { fromViem } from '@injectivelabs/client/viem'
import { bank } from '@injectivelabs/client/actions/bank'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { tx, fetchTx } from '@injectivelabs/client/actions/tx'
import { fromOfflineSigner } from '@injectivelabs/client/cosmos'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { Query as BankQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/query_pb'
import { Query as AuthQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/query_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import { Query as TxFeesQuery } from '@injectivelabs/core-proto-ts-v2/generated/injective/txfees/v1beta1/query_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import {
  testnet,
  forkNetwork,
  createBaseClient,
  GrpcTransportError,
  AmbiguousBroadcastError,
} from '@injectivelabs/client'
import {
  buildSignDoc,
  computeTxHash,
  ethToInjective,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '@injectivelabs/client/encoding'
import { fail, createGrpcWebFetch } from './testing.js'
import { createSequenceManager } from '../tx/sequence.js'
import type { ViemWalletTypedDataParameters } from '@injectivelabs/client/viem'
import type {
  TxStatusEvent,
  CreateBaseClientOptions,
} from '@injectivelabs/client'
import type { RpcHandlers } from './testing.js'

const HEIGHT = 1_000n
const GAS_USED = 100_000n
const ACCOUNT_NUMBER = 7n
const UNAVAILABLE = 14
const PRIVATE_KEY = '01'.repeat(32)
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const NETWORK = forkNetwork(testnet, {
  endpoints: { indexer: 'https://indexer.test' },
})

const SERVICES = [BankQuery, AuthQuery, TxService, TxFeesQuery, BlockService]

let nodes = 0

const signer = fromPrivateKey(PRIVATE_KEY)
const evmSigner = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
const { pubKey: PUB_KEY, address: SENDER } = await signer.getAccount()

const decodeTx = (txBytes: Uint8Array) => {
  const { bodyBytes, authInfoBytes, signatures } = TxRaw.fromBinary(txBytes)
  const { messages, extensionOptions } = TxBody.fromBinary(bodyBytes)
  const { signerInfos } = AuthInfo.fromBinary(authInfoBytes)
  const { sequence, modeInfo, publicKey } = signerInfos[0]!

  return {
    sequence,
    bodyBytes,
    signatures,
    authInfoBytes,
    extensionOptions,
    hash: computeTxHash(txBytes),
    pubKey: PubKey.fromBinary(publicKey!.value).key,
    msgs: messages.map(({ value }) => MsgSend.fromBinary(value)),
    signMode:
      modeInfo?.sum.oneofKind === 'single' ? modeInfo.sum.single.mode : 0,
  }
}

type DecodedTx = ReturnType<typeof decodeTx>

const createNode = (overrides: RpcHandlers = {}) => {
  const calls: { readonly method: string; readonly headers: Headers }[] = []
  const accepted: DecodedTx[] = []
  const endpoint = `https://chain-${++nodes}.test`

  const handlers: RpcHandlers = {
    Balance: ({ denom }) => ({ balance: { denom, amount: '25' } }),
    GetEipBaseFee: () => ({
      baseFee: { baseFee: `160000000${'0'.repeat(18)}` },
    }),
    GetLatestBlock: () => ({ sdkBlock: { header: { height: HEIGHT } } }),
    Simulate: () => ({ gasInfo: { gasUsed: GAS_USED, gasWanted: 1n } }),
    Account: ({ address }) => ({
      account: {
        typeUrl: '/cosmos.auth.v1beta1.BaseAccount',
        value: BaseAccount.toBinary(
          BaseAccount.create({
            address,
            accountNumber: ACCOUNT_NUMBER,
            sequence: BigInt(accepted.length),
          }),
        ),
      },
    }),
    BroadcastTx: ({ txBytes }) => {
      const decoded = decodeTx(txBytes)

      expect(decoded.sequence).toBe(BigInt(accepted.length))
      accepted.push(decoded)

      return { txResponse: { txhash: decoded.hash } }
    },
    GetTx: ({ hash }) => ({ txResponse: { txhash: hash, height: HEIGHT } }),
    ...overrides,
  }

  const fetch = createGrpcWebFetch({
    endpoint,
    handlers,
    services: SERVICES,
    onCall: (method, headers) => calls.push({ method, headers }),
  })

  return {
    calls,
    accepted,
    count: (method: string) =>
      calls.filter((call) => call.method === method).length,
    connect: (options?: Omit<CreateBaseClientOptions, 'signer'>) =>
      createBaseClient({
        fetch,
        network: forkNetwork(NETWORK, { endpoints: { grpc: endpoint } }),
        ...options,
        signer: undefined,
      })
        .extend(bank())
        .extend(tx()),
  }
}

const isSignedDirectly = (decoded: DecodedTx): boolean =>
  secp256k1.verify(
    decoded.signatures[0]!,
    computeDirectSignDigest(
      buildSignDoc({
        ...decoded,
        chainId: NETWORK.chainId,
        accountNumber: ACCOUNT_NUMBER,
      }),
    ),
    decoded.pubKey,
  )

describe('a client with a private key', () => {
  it('reads without a signer, and sends once it has one', async () => {
    const { calls, connect, accepted } = createNode()
    const readOnly = connect()
    const client = readOnly.withSigner(signer)

    expect(
      await readOnly.bank.fetchBalance({ address: SENDER, denom: 'inj' }),
    ).toEqual({ denom: 'inj', amount: 25n })

    const msgs = await Promise.all([
      client.bank.prepareSend({ to: RECIPIENT, amount: '1.5', denom: 'inj' }),
      client.bank.prepareSend({ to: RECIPIENT, amount: 2n, denom: 'peggy' }),
    ])
    const { fee, gasLimit } = await client.tx.simulate(msgs)

    expect(gasLimit).toBe(120_000n)
    expect(fee.amount).toEqual([{ denom: 'inj', amount: '19200000000000' }])
    expect(accepted).toEqual([])

    const events: TxStatusEvent[] = []
    const receipt = await client.tx.send(msgs, {
      onStatus: (event) => events.push(event),
    })

    expect(accepted).toHaveLength(1)

    const [sent] = accepted

    expect(sent!.msgs).toEqual([
      {
        fromAddress: SENDER,
        toAddress: RECIPIENT,
        amount: [{ denom: 'inj', amount: '1500000000000000000' }],
      },
      {
        fromAddress: SENDER,
        toAddress: RECIPIENT,
        amount: [{ denom: 'peggy', amount: '2' }],
      },
    ])
    expect(isSignedDirectly(sent!)).toBe(true)
    expect(receipt).toMatchObject({
      code: 0,
      height: HEIGHT,
      txHash: sent!.hash,
    })
    expect(events.map(({ stage }) => stage)).toEqual([
      'signing',
      'broadcast',
      'included',
    ])

    expect(await fetchTx(client, { hash: receipt.txHash })).toEqual(receipt)
    expect(calls.at(-1)!.method).toBe('GetTx')
  })
})

describe('several clients of one account', () => {
  it('counts sequences together when they use the same endpoint', async () => {
    const { count, connect, accepted } = createNode()
    const [first, second] = [connect(), connect({ timeout: 5_000 })]
    const request = { to: RECIPIENT, amount: 1n, denom: 'inj' }

    await Promise.all(
      [first, second, first, second].map((client) =>
        client.withSigner(signer).bank.send(request),
      ),
    )

    expect(accepted.map(({ sequence }) => sequence)).toEqual([0n, 1n, 2n, 3n])
    expect(count('Account')).toBe(1)
  })
})

describe('a client made from another one', () => {
  it('knows the decimals that the other one looked up', async () => {
    const { count, connect } = createNode({
      DenomMetadata: () => ({
        metadata: {
          base: 'peggy',
          display: 'usdt',
          denomUnits: [{ denom: 'usdt', exponent: 6 }],
        },
      }),
    })
    const readOnly = connect()
    const request = { to: RECIPIENT, amount: '1', denom: 'peggy' }

    await readOnly.bank.prepareSend({ ...request, from: SENDER })
    await readOnly.withSigner(signer).bank.prepareSend(request)

    expect(count('DenomMetadata')).toBe(1)
  })
})

describe('a client with a wallet', () => {
  it('sends with a viem wallet client', async () => {
    const { connect, accepted } = createNode()
    const signTypedData = vi.fn((parameters: ViemWalletTypedDataParameters) =>
      evmSigner.signTypedData({
        ...parameters,
        types: { EIP712Domain: [], ...parameters.types },
      }),
    )
    const client = connect().withSigner(
      fromViem({
        signTypedData,
        account: { address: await evmSigner.getAddress() },
        chain: { id: NETWORK.evmChainId },
      }),
    )
    const request = { to: RECIPIENT, amount: '0.5', denom: 'inj' }

    const first = await client.bank.send(request)
    const second = await client.bank.send(request, { confirm: 'broadcast' })

    expect(signTypedData).toHaveBeenCalledTimes(2)
    expect(signTypedData.mock.calls[0]![0].domain.chainId).toBe(
      NETWORK.evmChainId,
    )
    expect(accepted.map(({ hash }) => hash)).toEqual([
      first.txHash,
      second.txHash,
    ])

    for (const { msgs, pubKey, signMode, extensionOptions } of accepted) {
      expect(pubKeyToInjectiveAddress(pubKey)).toBe(SENDER)
      expect(signMode).toBe(128)
      expect(extensionOptions).toHaveLength(1)
      expect(msgs[0]!.amount).toEqual([
        { denom: 'inj', amount: '500000000000000000' },
      ])
    }

    expect(await second.waitForInclusion()).toMatchObject({ height: HEIGHT })
  })

  it('sends with an offline signer', async () => {
    const { connect, accepted } = createNode()
    const client = connect().withSigner(
      fromOfflineSigner({
        getAccounts: async () => [
          { address: SENDER, pubkey: PUB_KEY, algo: 'ethsecp256k1' },
        ],
        signDirect: (address, signDoc) => signer.signDirect(address, signDoc),
      }),
    )

    await client.bank.send({ to: RECIPIENT, amount: 1n, denom: 'inj' })

    expect(accepted).toHaveLength(1)
    expect(isSignedDirectly(accepted[0]!)).toBe(true)
  })
})

describe('client options', () => {
  it('asks for the headers of each request', async () => {
    const { calls, connect } = createNode()
    let token = 0
    const client = connect({
      headers: async () => ({ authorization: `token-${++token}` }),
    })
    const request = { address: SENDER, denom: 'inj' }

    await client.bank.fetchBalance(request)
    await client.bank.fetchBalance(request)
    await client.bank.fetchBalance(request, {
      headers: { authorization: 'mine' },
    })

    expect(calls.map(({ headers }) => headers.get('authorization'))).toEqual([
      'token-1',
      'token-2',
      'mine',
    ])
  })

  it('takes the sequences of the given manager', async () => {
    const { count, connect, accepted } = createNode()
    const sequenceManager = createSequenceManager(async () => ({
      sequence: 0n,
      accountNumber: ACCOUNT_NUMBER,
    }))
    const client = connect({ sequenceManager }).withSigner(signer)

    await client.bank.send({ to: RECIPIENT, amount: 1n, denom: 'inj' })

    expect(isSignedDirectly(accepted[0]!)).toBe(true)
    expect(count('Account')).toBe(0)
  })

  type ReadOnlyClient = ReturnType<ReturnType<typeof createNode>['connect']>

  const READS: readonly (readonly [
    string,
    (client: ReadOnlyClient, retries?: number) => Promise<unknown>,
  ])[] = [
    [
      'Balance',
      ({ bank: { fetchBalance } }, retries) =>
        fetchBalance({ address: SENDER, denom: 'inj' }, { retries }),
    ],
    [
      'AllBalances',
      ({ bank: { listBalances } }, retries) =>
        listBalances({ address: SENDER }, { retries }).firstPage(),
    ],
    [
      'SupplyOf',
      ({ bank: { fetchSupplyOf } }, retries) =>
        fetchSupplyOf({ denom: 'inj' }, { retries }),
    ],
    [
      'TotalSupply',
      ({ bank: { listTotalSupply } }, retries) =>
        listTotalSupply({}, { retries }).firstPage(),
    ],
    [
      'DenomMetadata',
      ({ bank: { fetchDenomMetadata } }, retries) =>
        fetchDenomMetadata({ denom: 'peggy' }, { retries }),
    ],
    [
      'DenomsMetadata',
      ({ bank: { listDenomsMetadata } }, retries) =>
        listDenomsMetadata({}, { retries }).firstPage(),
    ],
    [
      'Account',
      ({ tx: { fetchAccount } }, retries) =>
        fetchAccount({ address: SENDER }, { retries }),
    ],
    [
      'GetTx',
      ({ tx: { fetchTx: fetch } }, retries) =>
        fetch({ hash: 'AB'.repeat(32) }, { retries }),
    ],
  ]

  it.each(READS)('retries %s as often as configured', async (method, read) => {
    const { count, connect } = createNode({ [method]: fail(UNAVAILABLE) })

    await expect(read(connect({ retries: 0 }))).rejects.toThrow(
      GrpcTransportError,
    )
    expect(count(method)).toBe(1)

    await expect(read(connect({ retries: 0 }), 1)).rejects.toThrow(
      GrpcTransportError,
    )
    expect(count(method)).toBe(3)
  })

  it('applies the retries to the reads of a transaction', async () => {
    const { count, connect } = createNode({ Simulate: fail(UNAVAILABLE) })
    const client = connect({ retries: 1 }).withSigner(signer)

    await expect(
      client.bank.send({ to: RECIPIENT, amount: 1n, denom: 'inj' }),
    ).rejects.toThrow(GrpcTransportError)
    expect(count('Simulate')).toBe(2)
    expect(count('BroadcastTx')).toBe(0)
  })

  it('never retries a broadcast', async () => {
    const { count, connect } = createNode({ BroadcastTx: fail(UNAVAILABLE) })
    const client = connect({ retries: 5 }).withSigner(signer)

    await expect(
      client.bank.send({ to: RECIPIENT, amount: 1n, denom: 'inj' }),
    ).rejects.toThrow(AmbiguousBroadcastError)
    expect(count('BroadcastTx')).toBe(1)

    await expect(
      client.tx.broadcastRaw({ txBytes: new Uint8Array([1]) }),
    ).rejects.toThrow(AmbiguousBroadcastError)
    expect(count('BroadcastTx')).toBe(2)
  })
})
