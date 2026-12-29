import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { it, vi, expect, describe, afterEach } from 'vitest'
import { RpcError, UnaryCall } from '@protobuf-ts/runtime-rpc'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { EthAccount } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { BroadcastCosmosTxResponse } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_exchange_rpc_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { ExtensionOptionsWeb3Tx } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/tx_ext_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import { invalidateText } from '../client/testing.js'
import { ETH_ACCOUNT_TYPE_URL } from '../encoding/tx.js'
import { forkNetwork, CLIENT_INTERNAL } from '../types/index.js'
import {
  TxWriteError,
  waitForTransaction,
  executeTransaction,
  simulateTransaction,
  broadcastRawTransaction,
} from './index.js'
import {
  ChainError,
  SignerError,
  TimeoutError,
  FeeGrantError,
  TransportError,
  ValidationError,
  WrongChainError,
  UserRejectedError,
  GrpcTransportError,
  HttpTransportError,
  AccountMismatchError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
  UnexpectedResponseError,
} from '../errors/index.js'
import {
  buildTxRaw,
  bytesToHex,
  hexToBytes,
  buildTxBody,
  buildSignDoc,
  buildAuthInfo,
  computeTxHash,
  hashTypedData,
  injectiveToEth,
  encodePubKeyAny,
  buildEip712V1TypedData,
  buildEip712V2TypedData,
  computeAminoSignDigest,
  recoverTypedDataPubKey,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { TxContext } from './index.js'
import type {
  Signer,
  FeeMode,
  TxRouter,
  RoutedTx,
  TypedData,
  EncodedMsg,
  StdSignDoc,
  OnTxRecovery,
  DigestSigner,
  Eip712Signer,
  SignDocBytes,
  TxStatusEvent,
  FeeGrantFeeMode,
  ExecuteTxOptions,
  CosmosAminoSigner,
  CosmosDirectSigner,
  InjectiveTypedData,
  FeePayerCoSignContext,
} from '../types/index.js'

const NETWORK = forkNetwork(
  {
    name: 'local',
    chainId: 'injective-777',
    ethereumChainId: 11155111,
    evmChainId: 1337,
    endpoints: { grpc: 'http://chain', indexer: 'http://indexer' },
  },
  {},
)

const HEIGHT = 1_000n
const GAS_USED = 100_001n
const POLL = { pollIntervalMs: 1 }
const FIXED = { gas: { limit: 200_000n, price: 1n }, timeoutHeight: 50n }

const createKey = (seed: number) => {
  const privateKey = new Uint8Array(32).fill(seed)
  const pubKey = secp256k1.getPublicKey(privateKey, true)

  return {
    pubKey,
    address: pubKeyToInjectiveAddress(pubKey),
    sign: (digest: Uint8Array) =>
      secp256k1.sign(digest, privateKey).toCompactRawBytes(),
    signRecoverable: (digest: Uint8Array) => {
      const signature = secp256k1.sign(digest, privateKey)

      return new Uint8Array([
        ...signature.toCompactRawBytes(),
        signature.recovery + 27,
      ])
    },
  }
}

const withRecoveryId = (
  signature: Uint8Array,
  change: (v: number) => number,
): Uint8Array =>
  new Uint8Array([...signature.slice(0, 64), change(signature[64]!)])

const USER = createKey(1)
const PAYER = createKey(2)
const GRANTER = createKey(3)

const account = { address: USER.address, pubKey: USER.pubKey }

const signDocDigest = (signDoc: SignDocBytes) =>
  computeDirectSignDigest(buildSignDoc(signDoc))

const directSigner = (key = USER): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  getAccount: async () => ({ address: key.address, pubKey: key.pubKey }),
  signDirect: vi.fn(async (_address: string, signed: SignDocBytes) => ({
    signed,
    signature: key.sign(signDocDigest(signed)),
  })),
})

const eip712Signer = (overrides: Partial<Eip712Signer> = {}) => {
  const signed: TypedData[] = []
  const signer: Eip712Signer = {
    type: 'eip712',
    getAddress: async () => injectiveToEth(USER.address),
    signTypedData: async (typedData) => {
      signed.push(typedData)

      return bytesToHex(USER.signRecoverable(hashTypedData(typedData)))
    },
    ...overrides,
  }

  return { signer, signed }
}

const sendMsg = (): EncodedMsg => {
  const coins = [{ denom: 'inj', amount: '1' }]
  const json = {
    from_address: USER.address,
    to_address: GRANTER.address,
    amount: coins,
  }

  return {
    typeUrl: '/cosmos.bank.v1beta1.MsgSend',
    value: MsgSend.toBinary({
      fromAddress: USER.address,
      toAddress: GRANTER.address,
      amount: coins,
    }),
    toAmino: () => ({ type: 'cosmos-sdk/MsgSend', value: json }),
    toProtoJson: () => json,
  }
}

const MSGS = [sendMsg()]
const GATEWAY_MSG = { '@type': MSGS[0]!.typeUrl, ...MSGS[0]!.toProtoJson!() }

type Handler = (input: any) => unknown

const GENERATED_SERVICES = [TxService, BlockService]

const createTransport = (handlers: Record<string, Handler>) => {
  const calls: {
    readonly method: string
    readonly input: any
    readonly timeout?: number | Date
  }[] = []
  const transport: RpcTransport = {
    mergeOptions: (options) => ({ ...options }),
    unary: (method, input, options) => {
      const generated =
        GENERATED_SERVICES.find(
          ({ typeName }) => typeName === method.service.typeName,
        )?.methods.find(({ name }) => name === method.name) ?? method
      const answer = async () => {
        const request = generated.I.fromBinary(method.I.toBinary(input))
        const handler = handlers[method.name]

        calls.push({
          input: request,
          method: method.name,
          timeout: options.timeout,
        })

        if (!handler) {
          throw new RpcError(`Unexpected call: ${method.name}`, 'UNIMPLEMENTED')
        }

        const response = (await handler(request)) as object

        return method.O.fromBinary(
          response instanceof Uint8Array
            ? response
            : generated.O.toBinary(generated.O.create(response)),
          options.binaryOptions,
        )
      }

      return new UnaryCall(
        method,
        options.meta ?? {},
        input,
        Promise.resolve({}),
        answer() as Promise<any>,
        Promise.resolve({ code: 'OK', detail: '' }),
        Promise.resolve({}),
      )
    },
    serverStreaming: () => expect.unreachable(),
    clientStreaming: () => expect.unreachable(),
    duplex: () => expect.unreachable(),
  }

  return {
    calls,
    handlers,
    transport,
    count: (method: string) =>
      calls.filter((call) => call.method === method).length,
    find: (method: string) =>
      calls.filter((call) => call.method === method).at(-1)?.input,
  }
}

const decodeTx = (txBytes: Uint8Array) => {
  const { bodyBytes, authInfoBytes, signatures } = TxRaw.fromBinary(txBytes)
  const body = TxBody.fromBinary(bodyBytes)
  const [extension] = body.extensionOptions

  return {
    body,
    bodyBytes,
    signatures,
    authInfoBytes,
    hash: computeTxHash(txBytes),
    authInfo: AuthInfo.fromBinary(authInfoBytes),
    extension: extension && ExtensionOptionsWeb3Tx.fromBinary(extension.value),
  }
}

type DecodedTx = ReturnType<typeof decodeTx>

type ChainAccount = {
  readonly address: string
  readonly pubKey: Uint8Array
  readonly accountNumber: bigint
  sequence: bigint
  pending: bigint
  readonly isNew?: boolean
}

const createChain = (overrides: Record<string, Handler> = {}) => {
  const accounts: ChainAccount[] = [
    { ...USER, accountNumber: 7n, sequence: 5n, pending: 5n },
    { ...PAYER, accountNumber: 99n, sequence: 20n, pending: 20n },
  ]
  const accepted: DecodedTx[] = []
  const state = { isProducingBlocks: true, deliverCode: 0 }

  const findSigners = ({ authInfo }: DecodedTx) =>
    authInfo.signerInfos.map(({ publicKey, sequence }) => {
      const key = bytesToHex(publicKey!.value)
      const signer = accounts.find(
        ({ pubKey }) => bytesToHex(encodePubKeyAny(pubKey).value) === key,
      )

      return { signer, sequence }
    })

  const findMismatch = (tx: DecodedTx) => {
    const mismatch = findSigners(tx).find(
      ({ signer, sequence }) => signer && signer.pending !== sequence,
    )

    return (
      mismatch &&
      `account sequence mismatch, expected ${mismatch.signer!.pending}, ` +
        `got ${mismatch.sequence}: incorrect account sequence`
    )
  }

  const checkTx = (txBytes: Uint8Array) => {
    const tx = decodeTx(txBytes)
    const rawLog = findMismatch(tx)

    if (rawLog) {
      return { code: 32, codespace: 'sdk', rawLog, txhash: tx.hash }
    }

    const signers = findSigners(tx)

    expect(tx.signatures).toHaveLength(signers.length)

    tx.authInfo.signerInfos.forEach(({ modeInfo }, index) => {
      const { signer } = signers[index]!

      if (
        modeInfo?.sum.oneofKind === 'single' &&
        modeInfo.sum.single.mode === 1
      ) {
        const digest = signDocDigest({
          ...tx,
          chainId: NETWORK.chainId,
          accountNumber: signer!.accountNumber,
        })

        expect(
          secp256k1.verify(tx.signatures[index]!, digest, signer!.pubKey),
        ).toBe(true)
      }
    })
    signers.forEach(({ signer }) => signer!.pending++)
    accepted.push(tx)

    return { code: 0, txhash: tx.hash }
  }

  const grpc = createTransport({
    Account: ({ address }) => {
      const found = accounts.find((entry) => entry.address === address)

      if (!found) {
        throw new RpcError(`account ${address} not found`, 'NOT_FOUND')
      }

      const { accountNumber, sequence } = found

      return {
        account: {
          typeUrl: ETH_ACCOUNT_TYPE_URL,
          value: EthAccount.toBinary({
            codeHash: new Uint8Array(),
            baseAccount: BaseAccount.create({
              address,
              sequence,
              accountNumber,
              pubKey: encodePubKeyAny(found.pubKey),
            }),
          }),
        },
      }
    },
    Simulate: ({ txBytes }) => {
      const tx = decodeTx(txBytes)
      const mismatch = findMismatch(tx)

      expect(tx.signatures).toEqual(
        tx.authInfo.signerInfos.map(() => new Uint8Array()),
      )

      if (mismatch) {
        throw new RpcError(encodeURIComponent(mismatch), 'UNKNOWN')
      }

      return { gasInfo: { gasUsed: GAS_USED, gasWanted: 300_000_000n } }
    },
    GetEipBaseFee: () => ({
      baseFee: { baseFee: `${170_000_000n * 10n ** 18n}` },
    }),
    GetLatestBlock: () => ({ sdkBlock: { header: { height: HEIGHT } } }),
    BroadcastTx: ({ txBytes, mode }) => {
      expect(mode).toBe(2)

      return { txResponse: checkTx(txBytes) }
    },
    GetTx: ({ hash }) => {
      const tx = accepted.find((entry) => entry.hash === hash)

      if (!tx || !state.isProducingBlocks) {
        throw new RpcError(`tx not found: ${hash}`, 'NOT_FOUND')
      }

      return {
        txResponse: {
          txhash: hash,
          height: HEIGHT + 1n,
          code: state.deliverCode,
          codespace: state.deliverCode ? 'bank' : '',
          rawLog: state.deliverCode ? 'insufficient funds' : '',
          gasUsed: GAS_USED,
          gasWanted: 120_002n,
          timestamp: '2026-01-01T00:00:00Z',
          events: [
            {
              type: 'transfer',
              attributes: [{ key: 'amount', value: '1inj' }],
            },
          ],
        },
      }
    },
    ...overrides,
  })

  return { ...grpc, accepted, accounts, state, user: accounts[0]! }
}

type Chain = ReturnType<typeof createChain>

const createContext = (
  chain: Chain,
  signer: Signer,
  gateway?: RpcTransport,
): TxContext => ({
  [CLIENT_INTERNAL]: {
    signer,
    network: NETWORK,
    feeMode: { type: 'direct' },
    transports: {
      grpc: chain.transport,
      indexer: chain.transport,
      web3Gateway: gateway,
    },
  },
})

const withRecovery = (
  { [CLIENT_INTERNAL]: internals }: TxContext,
  onTxRecovery: OnTxRecovery,
): TxContext => ({ [CLIENT_INTERNAL]: { ...internals, onTxRecovery } })

const feeOf = ({ authInfo }: DecodedTx) => authInfo.fee

const sequencesOf = ({ authInfo }: DecodedTx) =>
  authInfo.signerInfos.map(({ sequence }) => sequence)

const catchError = (promise: Promise<unknown>): Promise<any> =>
  promise.then(
    () => expect.unreachable('Expected a rejection'),
    (error) => error,
  )

afterEach(() => {
  vi.useRealTimers()
})

describe('executeTransaction', () => {
  it('signs, sends and waits until the transaction is in a block', async () => {
    const chain = createChain()
    const events: TxStatusEvent[] = []

    chain.state.isProducingBlocks = false

    const pending = executeTransaction(
      createContext(chain, directSigner()),
      MSGS,
      { ...POLL, memo: 'hi', onStatus: (event) => events.push(event) },
    )

    await vi.waitFor(() => expect(chain.count('GetTx')).toBeGreaterThan(2))
    expect(events.map(({ stage }) => stage)).toEqual(['signing', 'broadcast'])
    chain.state.isProducingBlocks = true

    const receipt = await pending
    const [tx] = chain.accepted
    const txHash = tx!.hash

    expect(receipt).toEqual({
      txHash,
      code: 0,
      rawLog: '',
      codespace: '',
      height: HEIGHT + 1n,
      gasUsed: GAS_USED,
      gasWanted: 120_002n,
      timestamp: '2026-01-01T00:00:00Z',
      events: [
        { type: 'transfer', attributes: [{ key: 'amount', value: '1inj' }] },
      ],
    })
    expect(events).toEqual([
      { stage: 'signing' },
      { stage: 'broadcast', txHash },
      { stage: 'included', txHash },
    ])
    expect(tx!.body).toMatchObject({ memo: 'hi', timeoutHeight: 1_060n })
    expect(feeOf(tx!)).toMatchObject({
      payer: '',
      granter: '',
      gasLimit: 120_002n,
      amount: [{ denom: 'inj', amount: '20400340000000' }],
    })
  })

  it('needs no other request when everything is given', async () => {
    const chain = createChain()

    await executeTransaction(createContext(chain, directSigner()), MSGS, {
      ...FIXED,
      confirm: 'broadcast',
    })

    expect(chain.calls.map(({ method }) => method)).toEqual([
      'Account',
      'BroadcastTx',
    ])
  })

  it('sends the next transaction while the first waits for a block', async () => {
    const chain = createChain()
    const context = createContext(chain, directSigner())

    chain.state.isProducingBlocks = false

    const first = await executeTransaction(context, MSGS, {
      ...POLL,
      confirm: 'broadcast',
    })
    const included = first.waitForInclusion()

    await vi.waitFor(() => expect(chain.count('GetTx')).toBeGreaterThan(0))

    const others = await Promise.all(
      [1, 2, 3].map(() =>
        executeTransaction(context, MSGS, { ...POLL, confirm: 'broadcast' }),
      ),
    )

    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n, 6n, 7n, 8n])
    expect(new Set(others.map(({ txHash }) => txHash)).size).toBe(3)
    expect(chain.count('BroadcastTx')).toBe(4)

    chain.state.isProducingBlocks = true
    expect((await included).txHash).toBe(first.txHash)
  })

  it('only shares sequences between clients of the same transport', async () => {
    const [chain, other] = [createChain(), createChain()]
    const options = { ...FIXED, confirm: 'broadcast' } as const

    for (const target of [chain, chain, other]) {
      await executeTransaction(
        createContext(target, directSigner()),
        MSGS,
        options,
      )
    }

    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n, 6n])
    expect(other.accepted.flatMap(sequencesOf)).toEqual([5n])
  })

  it('signs again once when the node rejects the sequence', async () => {
    const chain = createChain()
    const signer = directSigner()
    const context = createContext(chain, signer)
    const options = { ...FIXED, confirm: 'broadcast' } as const

    await executeTransaction(context, MSGS, options)
    chain.user.pending = 9n
    await executeTransaction(context, MSGS, options)
    await executeTransaction(context, MSGS, options)

    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n, 9n, 10n])
    expect(signer.signDirect).toHaveBeenCalledTimes(4)
    expect(chain.count('BroadcastTx')).toBe(4)
    expect(chain.count('Account')).toBe(2)
  })

  it('reports that it signs again after the node rejected the sequence', async () => {
    const chain = createChain()
    const onTxRecovery = vi.fn<OnTxRecovery>()
    const context = withRecovery(
      createContext(chain, directSigner()),
      onTxRecovery,
    )

    await executeTransaction(context, MSGS, FIXED)
    expect(onTxRecovery).not.toHaveBeenCalled()

    chain.user.pending = 9n
    await executeTransaction(context, MSGS, FIXED)

    expect(onTxRecovery.mock.calls).toEqual([
      [
        {
          type: 'sequenceResync',
          address: USER.address,
          expectedSequence: 9n,
          error: expect.any(SequenceMismatchError),
        },
      ],
    ])
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('listener')
      },
    ],
    ['rejects', () => Promise.reject(new Error('listener'))],
  ])('goes on when onTxRecovery %s', async (_name, listener) => {
    const chain = createChain()
    const onTxRecovery = vi.fn<OnTxRecovery>(listener)
    const context = withRecovery(
      createContext(chain, directSigner()),
      onTxRecovery,
    )

    await executeTransaction(context, MSGS, FIXED)
    chain.user.pending = 9n
    await executeTransaction(context, MSGS, FIXED)

    expect(onTxRecovery).toHaveBeenCalledOnce()
    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n, 9n])
  })

  it('gives up when the sequence is rejected twice', async () => {
    const chain = createChain({
      BroadcastTx: () => ({
        txResponse: {
          code: 32,
          codespace: 'sdk',
          rawLog: 'account sequence mismatch, expected 6, got 5',
        },
      }),
    })
    const onTxRecovery = vi.fn<OnTxRecovery>()
    const context = withRecovery(
      createContext(chain, directSigner()),
      onTxRecovery,
    )
    const error = await catchError(executeTransaction(context, MSGS, FIXED))

    expect(error).toBeInstanceOf(SequenceMismatchError)
    expect(error).toMatchObject({ expectedSequence: 6n, gotSequence: 5n })
    expect(chain.count('BroadcastTx')).toBe(2)
    expect(onTxRecovery).toHaveBeenCalledOnce()
  })

  it.each([
    [
      'the caller aborts',
      (_chain: Chain, controller: AbortController) => controller.abort(),
    ],
    [
      'the account can not be read',
      (chain: Chain) => {
        chain.handlers.Account = () => {
          throw new RpcError('down', 'INVALID_ARGUMENT')
        }
      },
    ],
  ])(
    'keeps the rejection of the sequence when %s after it',
    async (_name, interrupt) => {
      const chain = createChain()
      const controller = new AbortController()

      chain.handlers.BroadcastTx = () => {
        interrupt(chain, controller)

        return {
          txResponse: {
            code: 32,
            codespace: 'sdk',
            rawLog: 'account sequence mismatch, expected 6, got 5',
          },
        }
      }

      const onTxRecovery = vi.fn<OnTxRecovery>()
      const context = withRecovery(
        createContext(chain, directSigner()),
        onTxRecovery,
      )
      const error = await catchError(
        executeTransaction(context, MSGS, {
          ...FIXED,
          signal: controller.signal,
        }),
      )

      expect(error).toBeInstanceOf(SequenceMismatchError)
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(onTxRecovery).not.toHaveBeenCalled()
    },
  )

  it.each(['UNAVAILABLE', 'DEADLINE_EXCEEDED', 'CANCELLED', 'INTERNAL'])(
    'does not send again when the response is lost (%s)',
    async (code) => {
      const sent: Uint8Array[] = []
      const chain = createChain({
        BroadcastTx: ({ txBytes }) => {
          sent.push(txBytes)
          throw new RpcError('connection lost', code)
        },
      })
      const context = createContext(chain, directSigner())
      const error = await catchError(executeTransaction(context, MSGS, FIXED))

      expect(error).toBeInstanceOf(AmbiguousBroadcastError)
      expect(error).not.toBeInstanceOf(TransportError)
      expect(sent).toHaveLength(1)
      expect(error.txHash).toBe(computeTxHash(sent[0]!))

      await catchError(executeTransaction(context, MSGS, FIXED))
      expect(chain.count('Account')).toBe(2)
    },
  )

  it.each([
    ['TimeoutError', 'NOT_FOUND', 'DEADLINE_EXCEEDED'],
    ['TimeoutError', 'INTERNAL', 'DEADLINE_EXCEEDED'],
    ['GrpcTransportError', 'PERMISSION_DENIED', 'PERMISSION_DENIED'],
  ])(
    'does not look safe to retry once sent (%s, %s)',
    async (name, status, code) => {
      const chain = createChain({
        GetTx: () => {
          throw new RpcError('failed', status)
        },
      })
      const context = createContext(chain, directSigner())
      const options = { ...FIXED, ...POLL, timeout: 10 }
      const error = await catchError(executeTransaction(context, MSGS, options))
      const [{ hash: txHash }] = chain.accepted as [DecodedTx]

      expect(error).toBeInstanceOf(AmbiguousBroadcastError)
      expect(error).not.toBeInstanceOf(TransportError)
      expect(error).toMatchObject({ code, txHash, cause: { name, txHash } })

      const handle = await executeTransaction(context, MSGS, {
        ...options,
        confirm: 'broadcast',
      })

      expect(
        await catchError(handle.waitForInclusion({ timeout: 10 })),
      ).toMatchObject({ name, code, txHash: handle.txHash })
    },
  )

  it('keeps the hash when aborted after it was sent', async () => {
    const chain = createChain()
    const controller = new AbortController()

    chain.state.isProducingBlocks = false

    const pending = catchError(
      executeTransaction(createContext(chain, directSigner()), MSGS, {
        ...FIXED,
        ...POLL,
        signal: controller.signal,
      }),
    )

    await vi.waitFor(() => expect(chain.count('GetTx')).toBeGreaterThan(0))
    controller.abort()

    const error = await pending

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({
      code: 'CANCELLED',
      txHash: chain.accepted[0]!.hash,
    })
  })

  it('accepts that the node has the transaction already', async () => {
    const sent: string[] = []
    const chain = createChain({
      BroadcastTx: ({ txBytes }) => {
        sent.push(computeTxHash(txBytes))

        return { txResponse: { code: 19, codespace: 'sdk', rawLog: 'cached' } }
      },
    })
    const context = createContext(chain, directSigner())
    const options = { ...FIXED, confirm: 'broadcast' } as const
    const first = await executeTransaction(context, MSGS, options)
    const second = await executeTransaction(context, MSGS, options)

    expect([first.txHash, second.txHash]).toEqual(sent)
    expect(first.txHash).not.toBe(second.txHash)
    expect(chain.count('Account')).toBe(1)
  })

  it('does not mistake the code of a module for it', async () => {
    const chain = createChain({
      BroadcastTx: () => ({
        txResponse: { code: 19, codespace: 'exchange', rawLog: 'failed' },
      }),
    })
    const error = await catchError(
      executeTransaction(createContext(chain, directSigner()), MSGS, FIXED),
    )

    expect(error).toBeInstanceOf(ChainError)
    expect(error).toMatchObject({ code: 19, codespace: 'exchange' })
  })

  it('resolves an outdated timeout height again when it is its turn', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })

    let height = HEIGHT
    const chain = createChain({
      GetLatestBlock: () => ({ sdkBlock: { header: { height } } }),
    })
    const signer = directSigner()
    const context = createContext(chain, signer)
    const controller = new AbortController()
    const options = { gas: FIXED.gas, confirm: 'broadcast' } as const

    vi.mocked(signer.signDirect).mockReturnValueOnce(new Promise(() => {}))

    const blocking = catchError(
      executeTransaction(context, MSGS, {
        ...options,
        signal: controller.signal,
      }),
    )

    await vi.waitFor(() => expect(signer.signDirect).toHaveBeenCalled())

    const queued = executeTransaction(context, MSGS, options)

    height += 100n
    vi.setSystemTime(Date.now() + 10_000)
    controller.abort()
    await Promise.all([blocking, queued])

    expect(chain.accepted[0]!.body.timeoutHeight).toBe(height + 60n)
  })

  it('reads the height of a node that only answers with `block`', async () => {
    const chain = createChain({
      GetLatestBlock: () => ({ block: { header: { height: HEIGHT } } }),
    })

    await executeTransaction(createContext(chain, directSigner()), MSGS, {
      gas: FIXED.gas,
    })

    expect(chain.accepted[0]!.body.timeoutHeight).toBe(HEIGHT + 60n)
  })

  it('resolves the timeout height again to sign again', async () => {
    let height = HEIGHT
    const chain = createChain({
      GetLatestBlock: () => ({ sdkBlock: { header: { height: height++ } } }),
    })

    chain.user.pending = 9n
    await executeTransaction(createContext(chain, directSigner()), MSGS, {
      gas: FIXED.gas,
      timeoutBlocks: 5,
    })

    expect(chain.count('BroadcastTx')).toBe(2)
    expect(chain.accepted[0]!.body.timeoutHeight).toBe(HEIGHT + 6n)
  })

  it('reuses the height and the gas price for 10 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })

    const chain = createChain()
    const context = createContext(chain, directSigner())
    const send = (options?: ExecuteTxOptions) =>
      executeTransaction(context, MSGS, { ...options, confirm: 'broadcast' })
    const count = () => [
      chain.count('GetLatestBlock'),
      chain.count('GetEipBaseFee'),
    ]

    await send()
    await send()
    expect(count()).toEqual([1, 1])

    await send({ timeoutBlocks: 5 })
    expect(count()).toEqual([2, 1])

    vi.setSystemTime(Date.now() + 10_000)
    await send()
    expect(count()).toEqual([3, 2])
  })

  it('fetches the gas price again after the node found it too low', async () => {
    const chain = createChain()
    const context = createContext(chain, directSigner())
    const { BroadcastTx } = chain.handlers
    const send = () =>
      executeTransaction(context, MSGS, { confirm: 'broadcast' })

    chain.handlers.BroadcastTx = () => ({
      txResponse: { code: 13, codespace: 'sdk', rawLog: 'insufficient fee' },
    })
    expect(await catchError(send())).toMatchObject({ code: 13 })
    expect(chain.count('BroadcastTx')).toBe(1)

    chain.handlers.BroadcastTx = BroadcastTx!
    await send()
    await send()
    expect(chain.count('GetEipBaseFee')).toBe(2)
  })

  it('leaves the line as soon as it is aborted', async () => {
    const chain = createChain()
    const signer = directSigner()
    const context = createContext(chain, signer)
    const first = new AbortController()
    const second = new AbortController()

    vi.mocked(signer.signDirect).mockReturnValueOnce(new Promise(() => {}))

    const blocking = catchError(
      executeTransaction(context, MSGS, { ...FIXED, signal: first.signal }),
    )

    await vi.waitFor(() => expect(signer.signDirect).toHaveBeenCalled())

    const queued = catchError(
      executeTransaction(context, MSGS, { ...FIXED, signal: second.signal }),
    )

    second.abort()

    expect(await queued).toMatchObject({ code: 'CANCELLED' })
    first.abort()
    await blocking

    await executeTransaction(context, MSGS, FIXED)
    expect(signer.signDirect).toHaveBeenCalledTimes(2)
    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n])
  })

  it('never lets a request hang for good', async () => {
    const chain = createChain()
    const context = createContext(chain, directSigner())
    const options = { confirm: 'broadcast' } as const

    await executeTransaction(context, MSGS, options)
    expect(new Set(chain.calls.map(({ method }) => method))).toContain(
      'BroadcastTx',
    )
    expect(new Set(chain.calls.map(({ timeout }) => timeout))).toEqual(
      new Set([30_000]),
    )

    chain.calls.splice(0)
    await executeTransaction(context, MSGS, { ...options, timeout: 5_000 })
    expect(new Set(chain.calls.map(({ timeout }) => timeout))).toEqual(
      new Set([5_000]),
    )
  })

  it('keeps the sequence when the user declines', async () => {
    const chain = createChain()
    const signer = directSigner()
    const context = createContext(chain, signer)

    vi.mocked(signer.signDirect).mockRejectedValueOnce(new Error('declined'))

    const error = await catchError(executeTransaction(context, MSGS, FIXED))

    expect(error).toBeInstanceOf(SignerError)
    expect(chain.count('BroadcastTx')).toBe(0)

    await executeTransaction(context, MSGS, FIXED)
    expect(chain.accepted.flatMap(sequencesOf)).toEqual([5n])
  })

  it('frees the account when aborted while the wallet is open', async () => {
    const chain = createChain()
    const signer = directSigner()
    const context = createContext(chain, signer)
    const controller = new AbortController()

    vi.mocked(signer.signDirect).mockReturnValueOnce(new Promise(() => {}))

    const onStatus = vi.fn()
    const aborted = catchError(
      executeTransaction(context, MSGS, {
        ...FIXED,
        onStatus,
        signal: controller.signal,
      }),
    )

    await vi.waitFor(() => expect(onStatus).toHaveBeenCalled())

    const next = executeTransaction(context, MSGS, FIXED)

    controller.abort()

    expect(await aborted).toMatchObject({ code: 'CANCELLED' })
    expect((await next).code).toBe(0)
    expect(chain.count('BroadcastTx')).toBe(1)
  })

  it('throws what the chain says about a failed transaction', async () => {
    const chain = createChain()

    chain.state.deliverCode = 5

    const error = await catchError(
      executeTransaction(createContext(chain, directSigner()), MSGS, FIXED),
    )

    expect(error).toBeInstanceOf(ChainError)
    expect(error).toMatchObject({
      code: 5,
      codespace: 'bank',
      rawLog: 'insufficient funds',
      txHash: chain.accepted[0]!.hash,
    })
  })

  it('ignores a listener that throws', async () => {
    const receipt = await executeTransaction(
      createContext(createChain(), directSigner()),
      MSGS,
      {
        ...FIXED,
        onStatus: () => {
          throw new Error('listener')
        },
      },
    )

    expect(receipt.code).toBe(0)
  })
})

describe('signers', () => {
  it('sends what a direct wallet signed, not what it was asked to', async () => {
    const chain = createChain()
    const signer: CosmosDirectSigner = {
      ...directSigner(),
      signDirect: async (_address, signDoc) => {
        const signed = {
          ...signDoc,
          bodyBytes: buildTxBody({ msgs: MSGS, memo: 'edited' }),
        }

        return { signed, signature: USER.sign(signDocDigest(signed)) }
      },
    }

    await executeTransaction(createContext(chain, signer), MSGS, FIXED)
    expect(chain.accepted[0]!.body.memo).toBe('edited')
  })

  it('supports signers that only sign a digest', async () => {
    const chain = createChain()
    const signer: DigestSigner = {
      type: 'digest',
      getAccount: async () => account,
      signDigest: async (digest) => USER.sign(digest),
    }

    await executeTransaction(createContext(chain, signer), MSGS, FIXED)
    expect(chain.accepted).toHaveLength(1)
  })

  it.each([
    { code: 4001, message: 'No' },
    { code: 5000, message: 'No' },
    new Error('User rejected the request.'),
    new Error('Wrapped', { cause: { code: 4001 } }),
  ])('recognizes that the user declined in any signer (%o)', async (cause) => {
    const decline = async () => {
      throw cause
    }
    const signers: Signer[] = [
      { ...directSigner(), signDirect: decline },
      { type: 'digest', signDigest: decline, getAccount: async () => account },
      { type: 'digest', getAccount: decline, signDigest: decline },
      eip712Signer({ signTypedData: decline }).signer,
    ]

    for (const signer of signers) {
      const error = await catchError(
        executeTransaction(createContext(createChain(), signer), MSGS, FIXED),
      )

      expect(error).toBeInstanceOf(UserRejectedError)
      expect(error.cause).toBe(cause)
    }
  })

  it('rebuilds the transaction from the signed Amino document', async () => {
    const chain = createChain()
    const documents: StdSignDoc[] = []
    const signer: CosmosAminoSigner = {
      type: 'cosmos-amino',
      getAccount: async () => account,
      signAmino: async (_address, signDoc) => {
        const signed = {
          ...signDoc,
          memo: 'edited',
          fee: { ...signDoc.fee, gas: '300000' },
        }

        documents.push(signed)

        return { signed, signature: USER.sign(computeAminoSignDigest(signed)) }
      },
    }

    await executeTransaction(createContext(chain, signer), MSGS, FIXED)

    const [tx] = chain.accepted

    expect(documents[0]).toMatchObject({ sequence: '5', account_number: '7' })
    expect(feeOf(tx!)?.gasLimit).toBe(300_000n)
    expect(tx!.body).toMatchObject({ memo: 'edited', timeoutHeight: 50n })
    expect(tx!.extension).toBeUndefined()
    expect(tx!.authInfo.signerInfos[0]?.modeInfo?.sum).toMatchObject({
      single: { mode: 127 },
    })
  })

  it('recovers the key of an EIP-712 V2 signer and remembers it', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer()
    const context = createContext(chain, signer)

    await executeTransaction(context, MSGS, POLL)
    await executeTransaction(context, MSGS, POLL)

    const [first, second] = chain.accepted

    for (const tx of [first!, second!]) {
      expect(tx.authInfo.signerInfos).toHaveLength(1)
      expect(tx.authInfo.signerInfos[0]).toMatchObject({
        publicKey: encodePubKeyAny(USER.pubKey),
        modeInfo: { sum: { single: { mode: 128 } } },
      })
      expect(tx.extension?.typedDataChainID).toBe(
        BigInt(NETWORK.ethereumChainId),
      )
    }

    expect(first!.signatures[0]).toEqual(
      USER.signRecoverable(hashTypedData(signed[0]!)),
    )

    const keys = chain.calls
      .filter(({ method }) => method === 'Simulate')
      .map(({ input }) => decodeTx(input.txBytes).authInfo.signerInfos[0])

    expect(keys[0]?.publicKey).not.toEqual(encodePubKeyAny(USER.pubKey))
    expect(keys[1]?.publicKey).toEqual(encodePubKeyAny(USER.pubKey))
  })

  it.each([1337, 11155111])(
    'signs for the chain of the wallet (%i)',
    async (chainId) => {
      const chain = createChain()
      const { signer, signed } = eip712Signer({
        getChainId: async () => chainId,
      })

      await executeTransaction(createContext(chain, signer), MSGS, FIXED)

      expect(signed[0]?.domain.chainId).toBe(chainId)
      expect(chain.accepted[0]!.extension?.typedDataChainID).toBe(
        BigInt(chainId),
      )
    },
  )

  it.each<FeeMode>([{ type: 'direct' }, { type: 'feeDelegation' }])(
    'asks for nothing on a chain that it can not sign for, with $type fees',
    async (feeMode) => {
      const chain = createChain()
      const gateway = createTransport({})
      const { signer, signed } = eip712Signer({ getChainId: async () => 1 })
      const error = await catchError(
        executeTransaction(
          createContext(chain, signer, gateway.transport),
          MSGS,
          { ...FIXED, feeMode },
        ),
      )

      expect(error).toBeInstanceOf(WrongChainError)
      expect(error).toMatchObject({
        name: 'WrongChainError',
        walletChainId: 1,
        supportedChainIds: [1337, 11155111],
      })
      expect(signed).toEqual([])
      expect(chain.calls).toEqual([])
      expect(gateway.calls).toEqual([])
    },
  )

  it.each([
    ['a known key', { getPubKey: async () => USER.pubKey }],
    ['an unknown key', {}],
  ])(
    'rejects an EIP-712 signature of another account, with %s',
    async (_, overrides) => {
      const chain = createChain()
      const { signer } = eip712Signer({
        ...overrides,
        signTypedData: async (typedData) =>
          bytesToHex(PAYER.signRecoverable(hashTypedData(typedData))),
      })
      const error = await catchError(
        executeTransaction(createContext(chain, signer), MSGS, FIXED),
      )

      expect(error).toBeInstanceOf(AccountMismatchError)
      expect(error).toMatchObject({
        name: 'AccountMismatchError',
        actualAddress: PAYER.address,
        expectedAddress: USER.address,
      })
      expect(chain.count('BroadcastTx')).toBe(0)
    },
  )

  it('does not sign when the wallet has the key of another account', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer({
      getPubKey: async () => PAYER.pubKey,
    })
    const error = await catchError(
      executeTransaction(createContext(chain, signer), MSGS, FIXED),
    )

    expect(error).toMatchObject({
      name: 'AccountMismatchError',
      actualAddress: PAYER.address,
      expectedAddress: USER.address,
    })
    expect(signed).toEqual([])
    expect(chain.calls).toEqual([])
  })

  it('broadcasts the same signature for a recovery id of 0 or 1', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer()
    const ledger: Eip712Signer = {
      ...signer,
      signTypedData: async (typedData) =>
        bytesToHex(
          withRecoveryId(
            hexToBytes(await signer.signTypedData(typedData)),
            (v) => v - 27,
          ),
        ),
    }

    await executeTransaction(createContext(chain, ledger), MSGS, FIXED)

    expect(chain.accepted[0]!.signatures[0]).toEqual(
      USER.signRecoverable(hashTypedData(signed[0]!)),
    )
  })

  it('supports EIP-712 V1', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer({ eip712Version: 'v1' })

    await executeTransaction(createContext(chain, signer), MSGS, FIXED)

    const [tx] = chain.accepted

    expect(signed[0]?.domain.verifyingContract).toBe('cosmos')
    expect(tx!.extension).toBeDefined()
    expect(tx!.authInfo.signerInfos[0]?.modeInfo?.sum).toMatchObject({
      single: { mode: 127 },
    })
  })
})

describe('messages that EIP-712 V1 does not support', () => {
  const msgs = [{ ...sendMsg(), eip712V1UnsupportedReason: 'it has integers' }]

  it.each<FeeMode>([{ type: 'direct' }, { type: 'feeDelegation' }])(
    'rejects them before asking for anything, with $type fees',
    async (feeMode) => {
      const chain = createChain()
      const gateway = createTransport({})
      const { signer, signed } = eip712Signer({ eip712Version: 'v1' })
      const context = createContext(chain, signer, gateway.transport)

      await expect(
        executeTransaction(context, msgs, { feeMode }),
      ).rejects.toThrow(ValidationError)
      await expect(
        simulateTransaction(context, msgs, { feeMode }),
      ).rejects.toThrow('Use V2')
      expect(signed).toEqual([])
      expect(chain.calls).toEqual([])
      expect(gateway.calls).toEqual([])
    },
  )

  it.each([
    ['EIP-712 V2', eip712Signer().signer],
    ['direct', directSigner()],
  ])('sends them with %s', async (_, signer) => {
    const chain = createChain()

    await executeTransaction(createContext(chain, signer), msgs, FIXED)

    expect(chain.accepted).toHaveLength(1)
  })
})

describe('the transaction router', () => {
  const createRouted = (txRouter: TxRouter, chain = createChain()) => {
    const { [CLIENT_INTERNAL]: internals } = createContext(
      chain,
      directSigner(),
    )
    const context: TxContext = { [CLIENT_INTERNAL]: { ...internals, txRouter } }

    return { chain, context, unrouted: { [CLIENT_INTERNAL]: internals } }
  }

  const sessionSigner = (): CosmosDirectSigner => ({
    type: 'cosmos-direct',
    getAccount: async () => PAYER,
    signDirect: async (_address, signed) => ({
      signed,
      signature: PAYER.sign(signDocDigest(signed)),
    }),
  })

  const routeToSession: TxRouter = async ({ context, msgs, options }) => ({
    msgs: [...msgs, sendMsg()],
    options: { ...options, memo: 'routed' },
    context: {
      [CLIENT_INTERNAL]: {
        ...context[CLIENT_INTERNAL],
        signer: sessionSigner(),
      },
    },
  })

  it('sends the routed messages with the routed signer and options', async () => {
    const txRouter = vi.fn(routeToSession)
    const { chain, context, unrouted } = createRouted(txRouter)

    await executeTransaction(context, MSGS, FIXED)

    const [tx] = chain.accepted

    expect(txRouter).toHaveBeenCalledExactlyOnceWith({
      msgs: MSGS,
      options: FIXED,
      context: unrouted,
    })
    expect(chain.accepted).toHaveLength(1)
    expect(sequencesOf(tx!)).toEqual([20n])
    expect(tx!.body).toMatchObject({ memo: 'routed', timeoutHeight: 50n })
    expect(tx!.body.messages).toHaveLength(2)
  })

  it('simulates what it would send', async () => {
    const txRouter = vi.fn(routeToSession)
    const { chain, context, unrouted } = createRouted(txRouter)
    const options = { gas: { adjustment: 1 } }
    const { gasLimit } = await simulateTransaction(context, MSGS, options)
    const { body, authInfo } = decodeTx(chain.find('Simulate').txBytes)

    expect(txRouter).toHaveBeenCalledExactlyOnceWith({
      options,
      msgs: MSGS,
      isSimulation: true,
      context: unrouted,
    })
    expect(gasLimit).toBe(GAS_USED)
    expect(body.memo).toBe('routed')
    expect(body.messages).toHaveLength(2)
    expect(authInfo.signerInfos[0]?.sequence).toBe(20n)
  })

  it('may leave the transaction as it is', async () => {
    const { chain, context } = createRouted(async (route) => route)

    await simulateTransaction(context, MSGS)
    await executeTransaction(context, MSGS)

    expect(sequencesOf(chain.accepted[0]!)).toEqual([5n])
  })

  it('stops the transaction when it throws', async () => {
    const error = new AutosignIneligibleError('No grant covers the message')
    const { chain, context } = createRouted(async () => {
      throw error
    })

    await expect(executeTransaction(context, MSGS)).rejects.toBe(error)
    expect(TxWriteError.isError(error)).toBe(true)
    await expect(simulateTransaction(context, MSGS)).rejects.toBe(error)
    expect(chain.calls).toEqual([])
  })

  describe('that asks for the outcome', () => {
    const createObserved = () => {
      const onOutcome = vi.fn<NonNullable<RoutedTx['onOutcome']>>()

      return {
        onOutcome,
        ...createRouted(async (route) => ({ ...route, onOutcome })),
      }
    }

    it('hears that it succeeded after inclusion', async () => {
      const stages: string[] = []
      const { context, onOutcome } = createObserved()

      onOutcome.mockImplementation((outcome) => stages.push(outcome))
      await executeTransaction(context, MSGS, {
        ...FIXED,
        onStatus: ({ stage }) => stages.push(stage),
      })

      expect(stages).toEqual(['signing', 'broadcast', 'included', 'accepted'])
    })

    it('hears that it succeeded right after broadcast in broadcast mode', async () => {
      const stages: string[] = []
      const { context, onOutcome } = createObserved()

      onOutcome.mockImplementation((outcome) => stages.push(outcome))
      await executeTransaction(context, MSGS, {
        ...FIXED,
        confirm: 'broadcast',
        onStatus: ({ stage }) => stages.push(stage),
      })

      expect(stages).toEqual(['signing', 'broadcast', 'accepted'])
    })

    it('hears why it was not sent', async () => {
      const { chain, context, onOutcome } = createObserved()
      const error = await executeTransaction(context, []).catch(
        (reason: unknown) => reason,
      )

      expect(error).toBeInstanceOf(ValidationError)
      expect(onOutcome.mock.calls).toEqual([['failed', error]])
      expect(chain.accepted).toHaveLength(0)
    })

    it('reports only failed when inclusion fails', async () => {
      const { chain, context, onOutcome } = createObserved()

      chain.state.deliverCode = 5

      const error = await executeTransaction(context, MSGS, FIXED).catch(
        (reason: unknown) => reason,
      )

      expect(error).toBeInstanceOf(ChainError)
      expect(onOutcome.mock.calls).toEqual([['failed', error]])
    })

    it('cannot fail a transaction that was sent', async () => {
      const { context, onOutcome } = createObserved()

      onOutcome.mockImplementation(() => {
        throw new Error('Broken')
      })

      await expect(
        executeTransaction(context, MSGS, FIXED),
      ).resolves.toMatchObject({ code: 0 })
      expect(onOutcome).toHaveBeenCalledExactlyOnceWith('accepted')
    })

    it('hears nothing about a simulation', async () => {
      const { context, onOutcome } = createObserved()

      await simulateTransaction(context, MSGS)
      expect(onOutcome).not.toHaveBeenCalled()
    })
  })
})

describe('fee grants', () => {
  const prerequisites = (response: object) =>
    createTransport({
      PrepareTxPrerequisites: () => ({ schemaVersion: '1', ...response }),
      GetFeePayer: () => ({
        feePayerPubKey: { key: bytesToHex(PAYER.pubKey) },
      }),
      BroadcastCosmosTx: () => ({ txHash: 'ab'.repeat(32) }),
    })

  const execMsg = (): EncodedMsg => ({
    value: new Uint8Array(),
    typeUrl: '/cosmos.authz.v1beta1.MsgExec',
  })
  const grantOf = (overrides: object = {}) => ({
    feeGrant: {
      revision: 'a',
      granterAddress: GRANTER.address,
      granteeAddress: USER.address,
      expiresAtMs: String(Date.now() + 3_600_000),
      allowedMessages: ['/cosmos.authz.v1beta1.MsgExec'],
      ...overrides,
    },
  })
  const limitedTo = (amount: bigint) => ({
    spendLimit: { denom: 'inj', amount: amount.toString() },
  })

  const createSponsored = ({
    signer = directSigner(),
    chain = createChain(),
    isSession = false,
  }: {
    readonly chain?: Chain
    readonly signer?: Signer
    readonly isSession?: boolean
  } = {}) => {
    const onTxRecovery = vi.fn<OnTxRecovery>()
    const answer = { current: grantOf() as object }
    const gateway = createTransport({
      PrepareTxPrerequisites: () => ({
        schemaVersion: '1',
        ...answer.current,
      }),
      GetFeePayer: () => ({
        feePayerPubKey: { key: bytesToHex(PAYER.pubKey) },
      }),
      BroadcastCosmosTx: () => ({ txHash: 'ab'.repeat(32) }),
    })
    const { [CLIENT_INTERNAL]: internals } = createContext(
      chain,
      signer,
      gateway.transport,
    )
    const context: TxContext = {
      [CLIENT_INTERNAL]: {
        ...internals,
        onTxRecovery,
        txRouter: async (route) => ({ ...route, isSession }),
      },
    }
    const send = (
      feeMode: Partial<FeeGrantFeeMode> = {},
      options: ExecuteTxOptions = FIXED,
      msgs = [execMsg()],
    ) =>
      executeTransaction(context, msgs, {
        ...options,
        confirm: 'broadcast',
        feeMode: { type: 'feeGrant', ...feeMode },
      })

    return {
      send,
      chain,
      answer,
      gateway,
      context,
      onTxRecovery,
      asked: () => gateway.count('PrepareTxPrerequisites'),
      delegated: () => gateway.count('BroadcastCosmosTx'),
      failGateway: () => {
        gateway.handlers.PrepareTxPrerequisites = () => {
          throw new RpcError('down', 'INVALID_ARGUMENT')
        }
      },
      rejectNext: (codespace: string, code: number) => {
        const { BroadcastTx } = chain.handlers

        chain.handlers.BroadcastTx = ({ txBytes }) => {
          chain.handlers.BroadcastTx = BroadcastTx!

          return {
            txResponse: {
              code,
              codespace,
              rawLog: 'rejected',
              txhash: computeTxHash(txBytes),
            },
          }
        }
      },
    }
  }

  describe('onTxRecovery', () => {
    const rejectSimulatedGrants = (chain: Chain) => {
      chain.handlers.Simulate = ({ txBytes }) => {
        if (decodeTx(txBytes).authInfo.fee?.granter) {
          throw new RpcError(
            encodeURIComponent('fee-grant not found: not found'),
            'UNKNOWN',
          )
        }

        return { gasInfo: { gasUsed: GAS_USED } }
      }
    }

    it('reports that no grant was found, before anything is signed', async () => {
      const { send, failGateway, delegated, onTxRecovery } = createSponsored()

      failGateway()
      await send({ fallbackToDelegation: true })

      expect(delegated()).toBe(1)
      expect(onTxRecovery.mock.calls).toEqual([
        [
          {
            type: 'feeGrantFallback',
            stage: 'beforeSign',
            error: expect.objectContaining({
              name: 'FeeGrantError',
              reason: 'unavailable',
            }),
          },
        ],
      ])
    })

    it.each([
      [
        'an automatic grant',
        {},
        { error: expect.objectContaining({ reason: 'rejected' }) },
      ],
      [
        'a granter',
        { granter: GRANTER.address },
        {
          granter: GRANTER.address,
          error: expect.any(GrpcTransportError),
        },
      ],
    ])(
      'reports that the simulation rejected %s',
      async (_name, feeMode, expected) => {
        const { send, chain, delegated, onTxRecovery } = createSponsored()

        rejectSimulatedGrants(chain)
        await send({ ...feeMode, fallbackToDelegation: true }, {})

        expect(delegated()).toBe(1)
        expect(onTxRecovery.mock.calls).toEqual([
          [{ type: 'feeGrantFallback', stage: 'beforeSign', ...expected }],
        ])
      },
    )

    it.each([
      ['an automatic grant', {}, 'FeeGrantError'],
      ['a granter', { granter: GRANTER.address }, 'ChainError'],
    ])(
      'reports that the node rejected %s, after a session signed',
      async (_name, feeMode, name) => {
        const { send, delegated, rejectNext, onTxRecovery } = createSponsored({
          isSession: true,
        })

        rejectNext('sdk', 38)
        await send({ ...feeMode, fallbackToDelegation: true })

        expect(delegated()).toBe(1)
        expect(onTxRecovery.mock.calls).toEqual([
          [
            {
              type: 'feeGrantFallback',
              stage: 'afterSign',
              granter: GRANTER.address,
              error: expect.objectContaining({ name, code: 38 }),
            },
          ],
        ])
      },
    )

    it.each([{}, { granter: GRANTER.address }])(
      'reports nothing without a fallback, with %o',
      async (feeMode) => {
        const { send, chain, delegated, rejectNext, onTxRecovery } =
          createSponsored({ isSession: true })

        await send({ ...feeMode, fallbackToDelegation: true })

        for (const fallbackToDelegation of [false, undefined]) {
          rejectNext('sdk', 38)
          await catchError(send({ ...feeMode, fallbackToDelegation }))
        }

        rejectSimulatedGrants(chain)
        await catchError(send(feeMode, {}))

        expect(delegated()).toBe(0)
        expect(onTxRecovery).not.toHaveBeenCalled()
      },
    )

    it('reports nothing when a wallet would have to sign again', async () => {
      const { send, rejectNext, onTxRecovery } = createSponsored()

      rejectNext('sdk', 38)
      await catchError(send({ fallbackToDelegation: true }))

      expect(onTxRecovery).not.toHaveBeenCalled()
    })

    it('reports nothing when it was aborted instead', async () => {
      const { send, chain, onTxRecovery } = createSponsored({ isSession: true })
      const controller = new AbortController()

      chain.handlers.BroadcastTx = () => {
        controller.abort()

        return { txResponse: { code: 38, codespace: 'sdk' } }
      }
      await catchError(
        send(
          { fallbackToDelegation: true },
          { ...FIXED, signal: controller.signal },
        ),
      )

      expect(onTxRecovery).not.toHaveBeenCalled()
    })
  })

  it('uses the given granter', async () => {
    const chain = createChain()
    const feeMode = { type: 'feeGrant', granter: GRANTER.address } as const

    await executeTransaction(createContext(chain, directSigner()), MSGS, {
      ...FIXED,
      feeMode,
    })

    expect(feeOf(chain.accepted[0]!)?.granter).toBe(GRANTER.address)
  })

  describe('with a granter', () => {
    const FALLBACK = {
      granter: GRANTER.address,
      fallbackToDelegation: true,
    } as const

    it.each([
      ['sdk', 38],
      ['feegrant', 2],
    ] as const)(
      'has a session send once more, with delegation, after %s %i',
      async (codespace, code) => {
        const signer = directSigner()
        const { send, asked, chain, gateway, rejectNext, delegated } =
          createSponsored({ signer, isSession: true })

        rejectNext(codespace, code)

        const { txHash } = await send(FALLBACK)

        expect(txHash).toBe('AB'.repeat(32))
        expect(
          feeOf(decodeTx(chain.find('BroadcastTx').txBytes)),
        ).toMatchObject({ payer: '', granter: GRANTER.address })
        expect(
          feeOf(decodeTx(gateway.find('BroadcastCosmosTx').tx)),
        ).toMatchObject({ granter: '', payer: PAYER.address })
        expect(signer.signDirect).toHaveBeenCalledTimes(2)
        expect(chain.count('BroadcastTx')).toBe(1)
        expect(delegated()).toBe(1)
        expect(asked()).toBe(0)
      },
    )

    it('sends nothing more when the grant pays', async () => {
      const { send, chain, delegated } = createSponsored({ isSession: true })

      await send(FALLBACK)

      expect(feeOf(chain.accepted[0]!)?.granter).toBe(GRANTER.address)
      expect(delegated()).toBe(0)
    })

    it.each([false, undefined])(
      'throws the rejection when `fallbackToDelegation` is %s',
      async (fallbackToDelegation) => {
        const { send, chain, delegated, rejectNext } = createSponsored({
          isSession: true,
        })

        rejectNext('sdk', 38)

        expect(
          await catchError(send({ ...FALLBACK, fallbackToDelegation })),
        ).toMatchObject({ code: 38, codespace: 'sdk', name: 'ChainError' })
        expect(chain.count('BroadcastTx')).toBe(1)
        expect(delegated()).toBe(0)
      },
    )

    it('never delegates what the node rejected for another reason', async () => {
      const { send, chain, delegated, rejectNext } = createSponsored({
        isSession: true,
      })

      rejectNext('sdk', 11)

      expect(await catchError(send(FALLBACK))).toMatchObject({
        code: 11,
        name: 'ChainError',
      })
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(0)
    })

    it('never sends again what may have been sent', async () => {
      const { send, chain, delegated } = createSponsored({ isSession: true })

      chain.handlers.BroadcastTx = () => {
        throw new RpcError('fee limit exceeded', 'UNAVAILABLE')
      }

      expect(await catchError(send(FALLBACK))).toBeInstanceOf(
        AmbiguousBroadcastError,
      )
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(0)
    })

    it('does not ask a wallet to sign twice', async () => {
      const signer = directSigner()
      const { send, delegated, rejectNext } = createSponsored({ signer })

      rejectNext('sdk', 38)

      expect(await catchError(send(FALLBACK))).toMatchObject({
        code: 38,
        codespace: 'sdk',
        name: 'ChainError',
      })
      expect(signer.signDirect).toHaveBeenCalledOnce()
      expect(delegated()).toBe(0)
    })

    it('has a wallet delegate when the simulation rejects the grant', async () => {
      const signer = directSigner()
      const { send, chain, delegated } = createSponsored({ signer })

      chain.handlers.Simulate = ({ txBytes }) => {
        if (decodeTx(txBytes).authInfo.fee?.granter) {
          throw new RpcError(
            encodeURIComponent('fee-grant not found: not found'),
            'UNKNOWN',
          )
        }

        return { gasInfo: { gasUsed: GAS_USED } }
      }

      await catchError(send({ granter: GRANTER.address }, {}))
      expect(delegated()).toBe(0)

      await send(FALLBACK, {})
      expect(signer.signDirect).toHaveBeenCalledOnce()
      expect(chain.count('BroadcastTx')).toBe(0)
      expect(delegated()).toBe(1)
    })

    it('needs a gateway to fall back to, before anything is signed', async () => {
      const chain = createChain()
      const signer = directSigner()

      expect(
        await catchError(
          executeTransaction(createContext(chain, signer), MSGS, {
            ...FIXED,
            feeMode: { type: 'feeGrant', ...FALLBACK },
          }),
        ),
      ).toBeInstanceOf(ValidationError)
      expect(signer.signDirect).not.toHaveBeenCalled()
      expect(chain.count('BroadcastTx')).toBe(0)
    })
  })

  describe('without a granter', () => {
    const FEE = 200_000n
    const REJECTIONS = [
      ['sdk', 5],
      ['sdk', 38],
      ['feegrant', 2],
      ['feegrant', 3],
      ['feegrant', 7],
    ] as const

    it('waits until the gateway created one', async () => {
      const { send, chain, answer, gateway } = createSponsored()

      answer.current = { retryAfterMs: 50n }

      const sending = send()

      await vi.waitFor(() =>
        expect(gateway.count('PrepareTxPrerequisites')).toBe(1),
      )
      answer.current = grantOf()
      await sending

      expect(gateway.count('PrepareTxPrerequisites')).toBe(2)
      expect(gateway.find('PrepareTxPrerequisites')).toMatchObject({
        schemaVersion: '1',
        requestFeeGrant: true,
        address: USER.address,
        chainId: NETWORK.chainId,
      })
      expect(feeOf(chain.accepted[0]!)?.granter).toBe(GRANTER.address)
    })

    it('uses a grant again until a minute before it ends', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })

      const { send, asked, answer } = createSponsored()

      await send()
      vi.setSystemTime(Date.now() + 3_539_000)
      await send()
      expect(asked()).toBe(1)

      vi.setSystemTime(Date.now() + 1_000)
      answer.current = grantOf({ revision: 'b' })
      await send()
      expect(asked()).toBe(2)
    })

    it('asks once for transactions at the same time', async () => {
      const { send, asked, chain } = createSponsored()

      await Promise.all([send(), send(), send()])

      expect(asked()).toBe(1)
      expect(chain.accepted).toHaveLength(3)
    })

    it('does not fail one transaction because another was aborted', async () => {
      const { send, asked, chain, gateway } = createSponsored()
      const controller = new AbortController()
      let finish = (_: object) => {}

      gateway.handlers.PrepareTxPrerequisites = () =>
        new Promise<object>((resolve) => {
          finish = resolve
        })

      const aborted = catchError(
        send({}, { ...FIXED, signal: controller.signal }),
      )
      const other = send()

      await vi.waitFor(() => expect(asked()).toBe(1))
      controller.abort()

      expect((await aborted).code).toBe('CANCELLED')
      finish(grantOf())
      await other
      expect(chain.accepted).toHaveLength(1)
      expect(asked()).toBe(1)
    })

    it('subtracts what it spent, and asks once more when too little is left', async () => {
      const { send, asked, answer, chain } = createSponsored()

      answer.current = grantOf(limitedTo(2n * FEE))
      await send()
      await send()
      expect(asked()).toBe(1)

      expect(await catchError(send())).toMatchObject({
        name: 'FeeGrantError',
        reason: 'spent',
      })
      expect(asked()).toBe(2)
      expect(chain.accepted).toHaveLength(2)

      answer.current = grantOf({ revision: 'b', ...limitedTo(3n * FEE) })
      await send()
      expect(asked()).toBe(3)
      expect(chain.accepted).toHaveLength(3)
    })

    it('does not subtract again what a later answer counted', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })

      const { send, answer, chain } = createSponsored()

      answer.current = grantOf(limitedTo(FEE))

      const handle = await send()

      await handle.waitForInclusion(POLL)
      vi.setSystemTime(Date.now() + 1)
      answer.current = grantOf({ revision: 'b', ...limitedTo(FEE) })
      await send()

      expect(chain.accepted).toHaveLength(2)
    })

    it('does not spend the same rest twice at the same time', async () => {
      const { send, answer, chain } = createSponsored()

      answer.current = grantOf(limitedTo(FEE))
      await send()
      answer.current = grantOf({ revision: 'b', ...limitedTo(2n * FEE) })

      const results = await Promise.allSettled([send(), send()])

      expect(
        results.filter(({ status }) => status === 'rejected'),
      ).toMatchObject([{ reason: { name: 'FeeGrantError', reason: 'spent' } }])
      expect(chain.accepted).toHaveLength(2)
    })

    it('does not count what a grant without a limit paid', async () => {
      const { send, answer, chain } = createSponsored()
      const expiresAtMs = String(Date.now() + 30_000)

      answer.current = grantOf({ expiresAtMs })
      await send()
      answer.current = grantOf({ revision: 'b', ...limitedTo(FEE) })
      await send()

      expect(chain.accepted).toHaveLength(2)
    })

    it('still knows what waits for a block when the grant ended', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })

      const { send, answer, chain, context } = createSponsored()
      const expiresAtMs = String(Date.now() + 30_000)
      const { [CLIENT_INTERNAL]: internals } = context

      answer.current = grantOf({ expiresAtMs, ...limitedTo(FEE) })
      await send()
      vi.setSystemTime(Date.now() + 31_000)

      answer.current = grantOf({ granteeAddress: PAYER.address })
      await executeTransaction(
        { [CLIENT_INTERNAL]: { ...internals, signer: directSigner(PAYER) } },
        [execMsg()],
        { ...FIXED, confirm: 'broadcast', feeMode: { type: 'feeGrant' } },
      )

      answer.current = grantOf({ revision: 'b', ...limitedTo(FEE) })
      expect(await catchError(send())).toMatchObject({ reason: 'spent' })
      expect(chain.accepted).toHaveLength(2)
    })

    it('spends nothing on what the wallet or the node refused', async () => {
      const signer = directSigner()
      const { send, asked, answer, chain, rejectNext } = createSponsored({
        signer,
      })

      answer.current = grantOf(limitedTo(FEE))
      vi.mocked(signer.signDirect).mockRejectedValueOnce(
        Object.assign(new Error('Request rejected'), { code: 4001 }),
      )
      expect(await catchError(send())).toBeInstanceOf(UserRejectedError)

      rejectNext('sdk', 4)
      expect(await catchError(send())).toBeInstanceOf(ChainError)

      await send()
      expect(chain.accepted).toHaveLength(1)
      expect(asked()).toBe(1)
    })

    it('counts what may have been sent as spent', async () => {
      const { send, answer, chain } = createSponsored()
      const { BroadcastTx } = chain.handlers

      answer.current = grantOf(limitedTo(FEE))
      chain.handlers.BroadcastTx = () => {
        chain.handlers.BroadcastTx = BroadcastTx!

        throw new RpcError('lost', 'UNAVAILABLE')
      }

      expect(await catchError(send())).toBeInstanceOf(AmbiguousBroadcastError)
      expect(await catchError(send())).toMatchObject({ reason: 'spent' })
      expect(chain.accepted).toHaveLength(0)
    })

    it('ignores a sequence from before the account was invalidated', async () => {
      const { send, asked, chain, gateway } = createSponsored()
      const { BroadcastTx } = chain.handlers
      let finish = (_: object) => {}

      gateway.handlers.PrepareTxPrerequisites = () =>
        new Promise<object>((resolve) => {
          finish = resolve
        })
      chain.handlers.BroadcastTx = (request) => {
        BroadcastTx!(request)
        chain.user.sequence = chain.user.pending
        chain.handlers.BroadcastTx = BroadcastTx!

        throw new RpcError('lost', 'UNAVAILABLE')
      }

      const waiting = send()

      await vi.waitFor(() => expect(asked()).toBe(1))
      expect(
        await catchError(send({ granter: GRANTER.address })),
      ).toBeInstanceOf(AmbiguousBroadcastError)
      finish({
        ...grantOf(),
        account: { sequence: '5', accountNumber: '7', address: USER.address },
      })
      await waiting

      expect(chain.accepted.map(sequencesOf)).toEqual([[5n], [6n]])
      expect(chain.count('BroadcastTx')).toBe(2)
    })

    it('uses the grant that it knows when the gateway is down', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })

      const { send, asked, chain, failGateway } = createSponsored()

      await send()
      failGateway()
      vi.setSystemTime(Date.now() + 3_550_000)
      await send()
      expect(asked()).toBe(2)
      expect(chain.accepted).toHaveLength(2)

      vi.setSystemTime(Date.now() + 50_000)
      expect(await catchError(send())).toMatchObject({ reason: 'unavailable' })
    })

    it('does not ask for messages that grants never cover', async () => {
      const { send, asked, chain } = createSponsored()

      expect(
        await catchError(send({}, FIXED, [execMsg(), sendMsg()])),
      ).toMatchObject({ name: 'FeeGrantError', reason: 'notCovered' })
      expect(asked()).toBe(0)
      expect(chain.accepted).toHaveLength(0)
    })

    it.each<[string, object]>([
      ['unavailable', { blockers: [{ code: 'FEE_GRANT_UNAVAILABLE' }] }],
      ['accountNotFound', { blockers: [{ code: 'ACCOUNT_NOT_FOUND' }] }],
      ['rejected', { blockers: [{ code: 'FEE_GRANT_REJECTED_REVISION' }] }],
      ['notCovered', { allowedMessages: ['/a.B'] }],
      ['spent', limitedTo(1n)],
    ])(
      'throws that the grant is `%s`, or has any signer delegate',
      async (reason, answered) => {
        const signer = directSigner()
        const { send, chain, answer, delegated } = createSponsored({ signer })

        answer.current = 'blockers' in answered ? answered : grantOf(answered)

        const error = await catchError(send())

        expect(error).toBeInstanceOf(FeeGrantError)
        expect(TxWriteError.isError(error)).toBe(true)
        expect(error.reason).toBe(reason)
        expect(signer.signDirect).not.toHaveBeenCalled()

        const { txHash } = await send({ fallbackToDelegation: true })

        expect(txHash).toBe('AB'.repeat(32))
        expect(delegated()).toBe(1)
        expect(signer.signDirect).toHaveBeenCalledOnce()
        expect(chain.count('BroadcastTx')).toBe(0)
      },
    )

    it.each(REJECTIONS)(
      'drops a grant that CheckTx rejects with %s %i, and reports it',
      async (codespace, code) => {
        const signer = directSigner()
        const { send, asked, chain, answer, gateway, rejectNext, delegated } =
          createSponsored({ signer })

        rejectNext(codespace, code)

        const error = await catchError(send({ fallbackToDelegation: true }))

        expect(error).toMatchObject({
          code,
          codespace,
          reason: 'rejected',
          name: 'FeeGrantError',
          txHash: expect.any(String),
        })
        expect(signer.signDirect).toHaveBeenCalledOnce()
        expect(delegated()).toBe(0)
        expect(chain.count('BroadcastTx')).toBe(1)

        expect(await catchError(send())).toMatchObject({ reason: 'rejected' })
        expect(asked()).toBe(2)
        expect(gateway.find('PrepareTxPrerequisites')).toMatchObject({
          rejectedFeeGrant: {
            revision: 'a',
            chainCode: code,
            transactionHash: error.txHash,
          },
        })

        answer.current = grantOf({ revision: 'b' })
        await send()
        expect(chain.accepted).toHaveLength(1)
      },
    )

    it('has a session send once more, with delegation, after a rejection', async () => {
      const { send, chain, delegated, rejectNext } = createSponsored({
        isSession: true,
      })

      rejectNext('feegrant', 2)

      const { txHash } = await send({ fallbackToDelegation: true })

      expect(txHash).toBe('AB'.repeat(32))
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(1)
    })

    it('does not send a third time when delegation fails too', async () => {
      const { send, chain, gateway, delegated, rejectNext } = createSponsored({
        isSession: true,
      })

      gateway.handlers.BroadcastCosmosTx = () => {
        throw new RpcError('lost', 'UNAVAILABLE')
      }
      rejectNext('feegrant', 2)

      expect(
        await catchError(send({ fallbackToDelegation: true })),
      ).toBeInstanceOf(AmbiguousBroadcastError)
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(1)
    })

    it('never sends again what may have been sent', async () => {
      const { send, chain, delegated } = createSponsored({ isSession: true })

      chain.handlers.BroadcastTx = () => {
        throw new RpcError('fee limit exceeded', 'UNAVAILABLE')
      }

      expect(
        await catchError(send({ fallbackToDelegation: true })),
      ).toBeInstanceOf(AmbiguousBroadcastError)
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(0)
    })

    it('never delegates what the node rejected for another reason', async () => {
      const { send, chain, delegated, rejectNext } = createSponsored({
        isSession: true,
      })

      rejectNext('sdk', 4)

      const error = await catchError(send({ fallbackToDelegation: true }))

      expect(error).toBeInstanceOf(ChainError)
      expect(error).not.toBeInstanceOf(FeeGrantError)
      expect(chain.count('BroadcastTx')).toBe(1)
      expect(delegated()).toBe(0)
    })

    it('has both attempts share one resync', async () => {
      const chain = createChain()
      const { send, gateway, delegated, rejectNext } = createSponsored({
        chain,
        isSession: true,
      })
      const mismatch = () => ({
        code: 32,
        codespace: 'sdk',
        rawLog:
          'account sequence mismatch, expected 9, got 5: incorrect account sequence',
      })
      const { BroadcastTx } = chain.handlers

      chain.handlers.BroadcastTx = () => {
        chain.handlers.BroadcastTx = BroadcastTx!
        rejectNext('feegrant', 2)

        return { txResponse: mismatch() }
      }
      gateway.handlers.BroadcastCosmosTx = () => {
        throw new RpcError(encodeURIComponent(mismatch().rawLog), 'UNKNOWN')
      }

      await catchError(send({ fallbackToDelegation: true }))

      expect(chain.count('BroadcastTx')).toBe(2)
      expect(delegated()).toBe(1)
    })

    it.each([
      [
        'the rejection of the grant',
        { name: 'FeeGrantError', reason: 'rejected', code: 2 },
        () => ({ txResponse: { code: 2, codespace: 'feegrant' } }),
      ],
      [
        'another rejection',
        { name: 'ChainError', code: 4 },
        () => ({ txResponse: { code: 4, codespace: 'sdk' } }),
      ],
      [
        'that it may have been sent',
        { name: 'AmbiguousBroadcastError' },
        () => {
          throw new RpcError('aborted', 'CANCELLED')
        },
      ],
    ])(
      'does not delegate once it was aborted, and throws %s',
      async (_name, expected, answerBroadcast) => {
        const { send, chain, context, delegated } = createSponsored({
          isSession: true,
        })
        const { [CLIENT_INTERNAL]: internals } = context
        const { txRouter } = internals
        const controller = new AbortController()
        const onBroadcast = vi.fn()

        Object.assign(internals, {
          txRouter: async (route: RoutedTx) => ({
            ...(await txRouter!(route)),
            onBroadcast,
          }),
        })
        chain.handlers.BroadcastTx = () => {
          controller.abort()

          return answerBroadcast()
        }

        const error = await catchError(
          send(
            { fallbackToDelegation: true },
            { ...FIXED, signal: controller.signal },
          ),
        )

        expect(error).toMatchObject({ ...expected, txHash: expect.any(String) })
        expect(onBroadcast).toHaveBeenCalledTimes(
          error instanceof AmbiguousBroadcastError ? 1 : 0,
        )
        expect(chain.count('BroadcastTx')).toBe(1)
        expect(delegated()).toBe(0)
      },
    )

    it('keeps the rejection when it is aborted while it delegates', async () => {
      const { send, gateway, delegated, rejectNext } = createSponsored({
        isSession: true,
      })
      const controller = new AbortController()

      gateway.handlers.GetFeePayer = () => {
        controller.abort()

        throw new RpcError('aborted', 'CANCELLED')
      }
      rejectNext('feegrant', 2)

      expect(
        await catchError(
          send(
            { fallbackToDelegation: true },
            { ...FIXED, signal: controller.signal },
          ),
        ),
      ).toMatchObject({ name: 'FeeGrantError', reason: 'rejected' })
      expect(delegated()).toBe(0)
    })

    it('is only cancelled when it is aborted before anything was sent', async () => {
      const { send, chain, answer, gateway, delegated } = createSponsored({
        isSession: true,
      })
      const controller = new AbortController()

      gateway.handlers.PrepareTxPrerequisites = () => {
        controller.abort()

        return answer.current
      }

      expect(
        await catchError(
          send(
            { fallbackToDelegation: true },
            { ...FIXED, signal: controller.signal },
          ),
        ),
      ).toMatchObject({ name: 'GrpcTransportError', code: 'CANCELLED' })
      expect(chain.count('BroadcastTx')).toBe(0)
      expect(delegated()).toBe(0)
    })

    it.each([
      'fee limit exceeded',
      'fee allowance expired: feegrant',
      'fee-grant not found: not found',
    ])('recognizes that a simulation rejects it with "%s"', async (text) => {
      const signer = directSigner()
      const { send, chain, delegated } = createSponsored({ signer })

      chain.handlers.Simulate = ({ txBytes }) => {
        if (decodeTx(txBytes).authInfo.fee?.granter) {
          throw new RpcError(encodeURIComponent(text), 'UNKNOWN')
        }

        return { gasInfo: { gasUsed: GAS_USED } }
      }

      expect(await catchError(send({}, {}))).toMatchObject({
        reason: 'rejected',
      })
      await send({ fallbackToDelegation: true }, {})

      expect(signer.signDirect).toHaveBeenCalledOnce()
      expect(delegated()).toBe(1)
    })

    it('does not blame the grant for a message that failed', async () => {
      const { send, chain, asked, delegated } = createSponsored({
        isSession: true,
      })
      const { Simulate } = chain.handlers

      chain.handlers.Simulate = () => {
        throw new RpcError(
          encodeURIComponent(
            'failed to execute message; message index: 0: fee limit exceeded: insufficient funds',
          ),
          'UNKNOWN',
        )
      }

      const error = await catchError(send({ fallbackToDelegation: true }, {}))

      expect(error).toBeInstanceOf(ChainError)
      expect(error).not.toBeInstanceOf(FeeGrantError)
      expect(delegated()).toBe(0)

      chain.handlers.Simulate = Simulate!
      await send({}, {})
      expect(asked()).toBe(1)
    })
  })

  it.each([
    ['v1', { granter: GRANTER.address }],
    ['v1', { fallbackToDelegation: true }],
    ['v2', { granter: GRANTER.address }],
    ['v2', { fallbackToDelegation: true }],
  ] as const)(
    'rejects EIP-712 %s with %o before asking for anything',
    async (eip712Version, grant) => {
      const chain = createChain()
      const gateway = prerequisites({})
      const { signer, signed } = eip712Signer({ eip712Version })
      const context = createContext(chain, signer, gateway.transport)
      const options = { feeMode: { type: 'feeGrant', ...grant } } as const

      for (const run of [executeTransaction, simulateTransaction]) {
        const error = await catchError(run(context, MSGS, options))

        expect(error).toBeInstanceOf(ValidationError)
        expect(error.message).toContain('feeDelegation')
      }

      expect([...signed, ...chain.calls, ...gateway.calls]).toEqual([])
    },
  )
})

describe('fee delegation', () => {
  const feeMode: FeeMode = { type: 'feeDelegation' }

  const createCosmosGateway = (
    chain: Chain,
    key: string,
    overrides: Record<string, Handler> = {},
  ) =>
    createTransport({
      GetFeePayer: () => ({ feePayer: PAYER.address, feePayerPubKey: { key } }),
      BroadcastCosmosTx: ({ tx, signature }) => {
        const { bodyBytes, authInfoBytes, signatures } = TxRaw.fromBinary(tx)
        const digest = signDocDigest({
          bodyBytes,
          authInfoBytes,
          accountNumber: 99n,
          chainId: NETWORK.chainId,
        })

        expect(signatures).toEqual([])

        const txBytes = buildTxRaw({
          bodyBytes,
          authInfoBytes,
          signatures: [hexToBytes(signature), PAYER.sign(digest)],
        })
        const call = chain.transport.unary(
          TxService.methods.find(({ name }) => name === 'BroadcastTx')!,
          { txBytes, mode: 2 },
          {},
        )

        return call.response.then(({ txResponse }: any) => ({
          ...txResponse,
          txHash: `0x${txResponse.txhash.toLowerCase()}`,
        }))
      },
      ...overrides,
    })

  it.each([
    ['0x hex', bytesToHex(PAYER.pubKey)],
    ['hex', bytesToHex(PAYER.pubKey).slice(2)],
    ['base64', Buffer.from(PAYER.pubKey).toString('base64')],
  ])(
    'has the gateway co-sign a Cosmos transaction (%s key)',
    async (_, key) => {
      const chain = createChain()
      const gateway = createCosmosGateway(chain, key)
      const context = createContext(chain, directSigner(), gateway.transport)

      const receipt = await executeTransaction(context, MSGS, {
        ...POLL,
        feeMode,
      })
      const [tx] = chain.accepted

      expect(receipt.txHash).toBe(tx!.hash)
      expect(feeOf(tx!)).toMatchObject({ payer: PAYER.address, granter: '' })
      expect(sequencesOf(tx!)).toEqual([5n, 20n])
      expect(gateway.find('BroadcastCosmosTx')).toMatchObject({
        senderAddress: USER.address,
        pubKey: {
          key: bytesToHex(USER.pubKey),
          type: '/injective.crypto.v1beta1.ethsecp256k1.PubKey',
        },
      })
    },
  )

  it('has the gateway create a Cosmos account that does not exist', async () => {
    const chain = createChain()
    const [user] = chain.accounts.splice(0, 1)
    const gateway = createCosmosGateway(chain, bytesToHex(PAYER.pubKey), {
      PrepareCosmosTx: () => {
        chain.accounts.push({ ...user!, sequence: 0n, pending: 0n })

        return {}
      },
    })

    await executeTransaction(
      createContext(chain, directSigner(), gateway.transport),
      MSGS,
      { ...FIXED, feeMode },
    )

    expect(gateway.count('PrepareCosmosTx')).toBe(1)
    expect(sequencesOf(chain.accepted[0]!)).toEqual([0n, 20n])
  })

  it('knows a rejection with raw bytes in its log', async () => {
    const chain = createChain()
    const gateway = createCosmosGateway(chain, bytesToHex(PAYER.pubKey), {
      BroadcastCosmosTx: () =>
        invalidateText(
          BroadcastCosmosTxResponse.toBinary(
            BroadcastCosmosTxResponse.create({
              code: 5,
              codespace: 'sdk',
              rawLog: '@@@@ has insufficient funds',
            }),
          ),
        ),
    })
    const error = await catchError(
      executeTransaction(
        createContext(chain, directSigner(), gateway.transport),
        MSGS,
        { ...FIXED, feeMode },
      ),
    )

    expect(error).toBeInstanceOf(ChainError)
    expect(error).toMatchObject({
      code: 5,
      codespace: 'sdk',
      rawLog: '\ufffd\ufffd\ufffd\ufffd has insufficient funds',
    })
  })

  it('does not send again when the gateway stops answering', async () => {
    const chain = createChain()
    const gateway = createCosmosGateway(chain, bytesToHex(PAYER.pubKey), {
      BroadcastCosmosTx: () => {
        throw new RpcError('connection lost', 'UNAVAILABLE')
      },
    })
    const error = await catchError(
      executeTransaction(
        createContext(chain, directSigner(), gateway.transport),
        MSGS,
        { ...FIXED, feeMode },
      ),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(gateway.count('BroadcastCosmosTx')).toBe(1)
  })

  const createEvmGateway = (overrides: Record<string, Handler> = {}) =>
    createTransport({
      PrepareTx: ({
        fee,
        memo,
        chainId,
        sequence,
        accountNumber,
        eip712Wrapper,
        timeoutHeight,
      }) => {
        const build =
          eip712Wrapper === 'v1'
            ? buildEip712V1TypedData
            : buildEip712V2TypedData
        const typedData = build({
          memo,
          sequence,
          msgs: MSGS,
          accountNumber,
          timeoutHeight,
          chainId: NETWORK.chainId,
          typedDataChainId: Number(chainId),
          fee: {
            gas: fee.gas || 123_456n,
            amount: [{ denom: 'inj', amount: '7' }],
            payer: PAYER.address,
          },
        })

        return {
          sequence,
          feePayer: PAYER.address,
          feePayerSig: '0xfee',
          pubKeyType: '/injective.crypto.v1beta1.ethsecp256k1.PubKey',
          data: JSON.stringify({
            ...typedData,
            // This is how the gateway sends it.
            domain: {
              ...typedData.domain,
              chainId: `0x${chainId.toString(16)}`,
            },
          }),
        }
      },
      BroadcastTx: () => ({ txHash: 'cd'.repeat(32) }),
      ...overrides,
    })

  it('signs the EIP-712 transaction that the gateway prepared', async () => {
    const chain = createChain()
    const gateway = createEvmGateway()
    const { signer, signed } = eip712Signer({ getChainId: async () => 1337 })
    const context = createContext(chain, signer, gateway.transport)

    const { txHash } = await executeTransaction(context, MSGS, {
      feeMode,
      memo: 'hi',
      confirm: 'broadcast',
    })
    const prepared = gateway.find('PrepareTx')
    const broadcast = gateway.find('BroadcastTx')

    expect(txHash).toBe('CD'.repeat(32))
    expect(prepared).toMatchObject({
      memo: 'hi',
      sequence: 5n,
      chainId: 1337n,
      accountNumber: 7n,
      eip712Wrapper: 'v2',
      timeoutHeight: 1_060n,
      skipSimulation: false,
      signerAddress: injectiveToEth(USER.address),
      fee: {
        gas: 0n,
        delegateFee: true,
        price: [{ denom: 'inj', amount: '170000000' }],
      },
    })
    expect(prepared.msgs).toEqual([utf8ToBytes(JSON.stringify(GATEWAY_MSG))])
    expect(signed[0]?.domain.chainId).toBe(1337)
    expect(broadcast).toMatchObject({
      mode: 'sync',
      chainId: 1337n,
      feePayerSig: '0xfee',
      msgs: prepared.msgs,
      feePayer: PAYER.address,
      pubKey: { key: bytesToHex(USER.pubKey) },
    })
    expect(JSON.parse(new TextDecoder().decode(broadcast.tx))).toEqual({
      msgs: null,
      context: signed[0]?.message.context,
    })
    expect(recoverTypedDataPubKey(signed[0]!, broadcast.signature)).toEqual(
      USER.pubKey,
    )

    await executeTransaction(context, MSGS, { feeMode, confirm: 'broadcast' })
    expect(gateway.find('PrepareTx').sequence).toBe(6n)
  })

  it('asks the chain when the gateway reports another sequence', async () => {
    const chain = createChain()
    const gateway = createEvmGateway()
    const { PrepareTx } = gateway.handlers
    const { signer, signed } = eip712Signer()

    gateway.handlers.PrepareTx = () => {
      gateway.handlers.PrepareTx = PrepareTx!

      throw new RpcError(
        'account sequence mismatch, expected 1000, got 5',
        'UNKNOWN',
      )
    }

    await executeTransaction(
      createContext(chain, signer, gateway.transport),
      MSGS,
      { feeMode, confirm: 'broadcast' },
    )

    expect(gateway.count('PrepareTx')).toBe(2)
    expect(gateway.find('PrepareTx').sequence).toBe(5n)
    expect(signed).toHaveLength(1)
  })

  const createTamperingGateway = (
    change: (prepared: { typedData: any; context: any; response: any }) => void,
  ) => {
    const { handlers } = createEvmGateway()

    return createEvmGateway({
      PrepareTx: (request) => {
        const response: any = handlers.PrepareTx!(request)
        const typedData = JSON.parse(response.data)
        const { message } = typedData
        const isV2 = request.eip712Wrapper === 'v2'
        const context = isV2 ? JSON.parse(message.context) : message

        change({ typedData, context, response })

        if (isV2) {
          message.context = JSON.stringify(context)
        }

        return { ...response, data: JSON.stringify(typedData) }
      },
    })
  }

  describe.each(['v1', 'v2'] as const)('of EIP-712 %s', (eip712Version) => {
    const send = async (gateway: ReturnType<typeof createTransport>) => {
      const { signer, signed } = eip712Signer({ eip712Version })
      const error = await catchError(
        executeTransaction(
          createContext(createChain(), signer, gateway.transport),
          MSGS,
          { ...FIXED, feeMode, memo: 'hi', confirm: 'broadcast' },
        ),
      )

      expect(signed).toEqual([])
      expect(gateway.count('BroadcastTx')).toBe(0)

      return error
    }

    const setPayer = (context: any, payer?: string) => {
      context.fee[eip712Version === 'v1' ? 'feePayer' : 'payer'] = payer
    }

    it.each([
      ['chain id', { chain_id: 'injective-1' }],
      ['account number', { account_number: 8 }],
      ['sequence', { sequence: 6 }],
      ['memo', { memo: 'bye' }],
      ['timeout height', { timeout_height: 0 }],
    ])('signs no other %s', async (name, changes) => {
      const error = await send(
        createTamperingGateway(({ context }) =>
          Object.assign(context, changes),
        ),
      )

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error.message).toContain(`another ${name}`)
    })

    it('signs no other gas limit than the one it was given', async () => {
      const error = await send(
        createTamperingGateway(({ context }) => {
          context.fee.gas = '200001'
        }),
      )

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error.message).toContain('another gas limit')
    })

    it('never makes the user pay the fee', async () => {
      const without = await send(
        createTamperingGateway(({ context }) => setPayer(context)),
      )
      const another = await send(
        createTamperingGateway(({ context }) =>
          setPayer(context, GRANTER.address),
        ),
      )
      const signer = await send(
        createTamperingGateway(({ context, response }) => {
          setPayer(context, USER.address)
          response.feePayer = USER.address
        }),
      )

      expect(without).toBeInstanceOf(UnexpectedResponseError)
      expect(without.message).toContain('without a fee payer')
      expect(another).toBeInstanceOf(UnexpectedResponseError)
      expect(another.message).toContain('another fee payer')
      expect(signer).toBeInstanceOf(UnexpectedResponseError)
      expect(signer.message).toContain('made the signer the fee payer')
    })

    it('signs no other message', async () => {
      const drain = createTamperingGateway(({ typedData: { message } }) => {
        const msgs = JSON.stringify(message.msgs).replaceAll(
          GRANTER.address,
          PAYER.address,
        )

        message.msgs = JSON.parse(msgs)
      })
      const error = await send(drain)

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error.message).toContain('another message')
    })
  })

  it('shows the user every field that EIP-712 V1 signs', async () => {
    const { signer, signed } = eip712Signer({ eip712Version: 'v1' })
    const hidden = createTamperingGateway(({ typedData: { types } }) => {
      types.MsgValue = types.MsgValue.filter(
        ({ name }: { name: string }) => name !== 'to_address',
      )
    })
    const error = await catchError(
      executeTransaction(
        createContext(createChain(), signer, hidden.transport),
        MSGS,
        { ...FIXED, feeMode, confirm: 'broadcast' },
      ),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(signed).toEqual([])
  })

  it('does not send a signature of another account to the gateway', async () => {
    const gateway = createEvmGateway()
    const { signer } = eip712Signer({
      getPubKey: async () => USER.pubKey,
      signTypedData: async (typedData) =>
        bytesToHex(PAYER.signRecoverable(hashTypedData(typedData))),
    })
    const error = await catchError(
      executeTransaction(
        createContext(createChain(), signer, gateway.transport),
        MSGS,
        { ...FIXED, feeMode },
      ),
    )

    expect(error).toBeInstanceOf(AccountMismatchError)
    expect(gateway.count('BroadcastTx')).toBe(0)
  })

  it('signs what the gateway prepared for EIP-712 V1', async () => {
    const chain = createChain()
    const gateway = createEvmGateway()
    const { signer, signed } = eip712Signer({ eip712Version: 'v1' })
    const { txHash } = await executeTransaction(
      createContext(chain, signer, gateway.transport),
      MSGS,
      { ...FIXED, feeMode, confirm: 'broadcast' },
    )

    expect(txHash).toBe('CD'.repeat(32))
    expect(signed[0]?.domain.chainId).toBe(NETWORK.ethereumChainId)
    expect(signed[0]?.message).toMatchObject({
      sequence: '5',
      account_number: '7',
      chain_id: NETWORK.chainId,
    })
  })

  it('signs with the types of EIP-712 V2, whatever the gateway says', async () => {
    const { signer, signed } = eip712Signer()
    const gateway = createTamperingGateway(({ typedData }) =>
      Object.assign(typedData, { types: {}, primaryType: 'Permit' }),
    )

    await executeTransaction(
      createContext(createChain(), signer, gateway.transport),
      MSGS,
      { ...FIXED, feeMode, confirm: 'broadcast' },
    )
    expect(signed[0]).toMatchObject({ primaryType: 'Tx' })
    expect(signed[0]?.types).toHaveProperty('Tx')
  })

  it.each([
    ['', 'an empty response'],
    ['{', 'malformed JSON'],
    ['null', 'no transaction'],
    ['{"message":{"context":"{","msgs":"[]"}}', 'a malformed context'],
  ])('does not leak the error of parsing %j (%s)', async (data) => {
    const { signer, signed } = eip712Signer()
    const gateway = createEvmGateway({ PrepareTx: () => ({ data }) })
    const error = await catchError(
      executeTransaction(
        createContext(createChain(), signer, gateway.transport),
        MSGS,
        { ...FIXED, feeMode },
      ),
    )

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(error.cause).toBeInstanceOf(Error)
    expect(signed).toEqual([])
  })

  it('does not leak the error of decoding the key of the fee payer', async () => {
    const chain = createChain()

    for (const key of ['%%%', 'AAAA']) {
      const gateway = createCosmosGateway(chain, key)

      await expect(
        executeTransaction(
          createContext(chain, directSigner(), gateway.transport),
          MSGS,
          { ...FIXED, feeMode },
        ),
      ).rejects.toThrow(UnexpectedResponseError)
    }
  })

  it('reports a transaction that was accepted without a hash', async () => {
    const chain = createChain()
    const gateway = createEvmGateway({ BroadcastTx: () => ({ txHash: '' }) })
    const error = await catchError(
      executeTransaction(
        createContext(chain, eip712Signer().signer, gateway.transport),
        MSGS,
        { ...FIXED, feeMode },
      ),
    )

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error.txHash).toBeUndefined()
    expect(chain.count('GetTx')).toBe(0)
  })

  it('prepares a transaction for an EVM account that does not exist', async () => {
    const chain = createChain()
    const gateway = createEvmGateway()

    chain.accounts.splice(0)
    await executeTransaction(
      createContext(chain, eip712Signer().signer, gateway.transport),
      MSGS,
      { ...FIXED, feeMode, confirm: 'broadcast' },
    )

    expect(gateway.find('PrepareTx')).toMatchObject({
      sequence: 0n,
      accountNumber: 0n,
      skipSimulation: true,
      fee: { gas: 200_000n },
    })
  })

  it.each([
    ['a Cosmos', directSigner],
    ['an EVM', () => eip712Signer().signer],
  ])(
    'does not take a 404 of the HTTP server for %s account that does not exist',
    async (_name, createSigner) => {
      const chain = createChain({
        Account: () => {
          throw Object.assign(new RpcError('Not Found', 'NOT_FOUND'), {
            cause: new HttpTransportError('Not Found', { status: 404 }),
          })
        },
      })
      const gateway = createEvmGateway()

      await expect(
        executeTransaction(
          createContext(chain, createSigner(), gateway.transport),
          MSGS,
          { ...FIXED, feeMode },
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 })
      expect(gateway.count('PrepareTx')).toBe(0)
      expect(gateway.count('PrepareCosmosTx')).toBe(0)
    },
  )

  it('needs a network with a gateway', async () => {
    await expect(
      executeTransaction(createContext(createChain(), directSigner()), MSGS, {
        feeMode,
      }),
    ).rejects.toThrow(ValidationError)
  })
})

describe('fee payers', () => {
  it('adds the payer of a Cosmos transaction as a second signer', async () => {
    const chain = createChain()
    const coSign = vi.fn(async ({ signDoc }: FeePayerCoSignContext) =>
      PAYER.sign(signDocDigest(signDoc)),
    )
    const feeMode = {
      coSign,
      type: 'feePayer',
      feePayer: PAYER.address,
    } as const
    const context = createContext(chain, directSigner())

    await executeTransaction(context, MSGS, { ...POLL, feeMode })
    await executeTransaction(context, MSGS, { ...POLL, feeMode })

    expect(coSign.mock.calls[0]?.[0]).toMatchObject({
      feePayer: PAYER.address,
      signDoc: { accountNumber: 99n },
    })
    expect(chain.accepted.map(sequencesOf)).toEqual([
      [5n, 20n],
      [6n, 21n],
    ])
    expect(feeOf(chain.accepted[0]!)?.payer).toBe(PAYER.address)
  })

  it('reports that the sequence of the payer was wrong', async () => {
    const chain = createChain()
    const onTxRecovery = vi.fn<OnTxRecovery>()
    const context = withRecovery(
      createContext(chain, directSigner()),
      onTxRecovery,
    )

    chain.accounts[1]!.pending = 30n
    await executeTransaction(context, MSGS, {
      ...FIXED,
      feeMode: {
        type: 'feePayer',
        feePayer: PAYER.address,
        coSign: async ({ signDoc }) => PAYER.sign(signDocDigest(signDoc)),
      },
    })

    expect(chain.accepted.map(sequencesOf)).toEqual([[5n, 30n]])
    expect(onTxRecovery.mock.calls).toMatchObject([
      [{ address: PAYER.address, expectedSequence: 30n }],
    ])
  })

  it('puts the payer of an EIP-712 transaction in the extension', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer()
    const coSigned: InjectiveTypedData[] = []

    await executeTransaction(createContext(chain, signer), MSGS, {
      ...POLL,
      feeMode: {
        type: 'feePayer',
        feePayer: PAYER.address,
        coSign: async ({ typedData }) => {
          coSigned.push(typedData!)

          return PAYER.signRecoverable(hashTypedData(typedData!))
        },
      },
    })

    const [tx] = chain.accepted

    expect(coSigned).toEqual(signed)
    expect(signed[0]?.message.context).toContain(`"payer":"${PAYER.address}"`)
    expect(tx!.signatures).toHaveLength(1)
    expect(sequencesOf(tx!)).toEqual([5n])
    expect(feeOf(tx!)?.payer).toBe('')
    expect(tx!.extension).toEqual({
      feePayer: PAYER.address,
      typedDataChainID: BigInt(NETWORK.ethereumChainId),
      feePayerSig: withRecoveryId(
        PAYER.signRecoverable(hashTypedData(signed[0]!)),
        (v) => v - 27,
      ),
    })
  })

  // go-ethereum, which the chain recovers the payer with, rejects 27 and 28.
  it.each([
    ['v1', 27, 0],
    ['v1', 28, 1],
    ['v1', 0, 0],
    ['v1', 1, 1],
    ['v2', 27, 0],
    ['v2', 28, 1],
    ['v2', 0, 0],
    ['v2', 1, 1],
  ] as const)(
    'has an EIP-712 %s payer that gives the recovery id %i send %i',
    async (eip712Version, v, recoveryId) => {
      const signature = withRecoveryId(new Uint8Array(65).fill(28), () => v)
      const original = signature.slice()
      const payer = { type: 'feePayer', feePayer: PAYER.address } as const

      for (const feeMode of [
        { ...payer, coSign: async () => signature },
        { ...payer, feePayerSignature: signature },
      ]) {
        const chain = createChain()
        const { signer } = eip712Signer({ eip712Version })

        await executeTransaction(createContext(chain, signer), MSGS, {
          ...FIXED,
          feeMode,
        })

        expect(chain.accepted[0]!.extension?.feePayerSig).toEqual(
          withRecoveryId(original, () => recoveryId),
        )
        expect(signature).toEqual(original)
      }
    },
  )

  it('rejects an EIP-712 payer signature with an invalid recovery id', async () => {
    const chain = createChain()
    const { signer } = eip712Signer()
    const badSignature = withRecoveryId(new Uint8Array(65).fill(1), () => 29)

    await expect(
      executeTransaction(createContext(chain, signer), MSGS, {
        ...FIXED,
        feeMode: {
          type: 'feePayer',
          feePayer: PAYER.address,
          feePayerSignature: badSignature,
        },
      }),
    ).rejects.toThrow(SignerError)
    expect(chain.accepted).toHaveLength(0)
  })

  it('accepts a signature made in advance, for exact terms only', async () => {
    const chain = createChain()
    const signDoc = {
      accountNumber: 99n,
      chainId: NETWORK.chainId,
      bodyBytes: buildTxBody({ msgs: MSGS, timeoutHeight: 50n }),
      authInfoBytes: buildAuthInfo({
        fee: {
          gas: 200_000n,
          payer: PAYER.address,
          amount: [{ denom: 'inj', amount: '200000' }],
        },
        signerInfos: [
          { pubKey: USER.pubKey, sequence: 5n, signMode: 'direct' },
          { pubKey: PAYER.pubKey, sequence: 20n, signMode: 'direct' },
        ],
      }),
    }
    const feeMode: FeeMode = {
      type: 'feePayer',
      feePayer: PAYER.address,
      feePayerPubKey: PAYER.pubKey,
      feePayerSignature: PAYER.sign(signDocDigest(signDoc)),
    }
    const context = createContext(chain, directSigner())

    await expect(
      executeTransaction(context, MSGS, { feeMode }),
    ).rejects.toThrow(ValidationError)

    await executeTransaction(context, MSGS, { ...FIXED, feeMode })
    expect(chain.accepted).toHaveLength(1)
  })

  it('needs exactly one way to get the signature of the payer', async () => {
    const chain = createChain()
    const context = createContext(chain, directSigner())
    const payer = { type: 'feePayer', feePayer: PAYER.address } as const
    const signature = new Uint8Array(64)
    const coSign = () => signature

    // @ts-expect-error neither
    const neither: FeeMode = payer
    // @ts-expect-error both
    const both: FeeMode = { ...payer, coSign, feePayerSignature: signature }

    for (const feeMode of [neither, both]) {
      for (const run of [executeTransaction, simulateTransaction]) {
        const error = await catchError(
          run(context, MSGS, { ...FIXED, feeMode }),
        )

        expect(error).toBeInstanceOf(ValidationError)
        expect(error.issues).toMatchObject([{ path: 'feeMode' }])
      }
    }

    expect(chain.calls).toEqual([])
  })

  it('does not deadlock two accounts that pay for each other', async () => {
    const chain = createChain()
    const send = (from: typeof USER, payer: typeof USER) =>
      executeTransaction(
        createContext(chain, {
          type: 'digest',
          getAccount: async () => from,
          signDigest: async (digest) => from.sign(digest),
        }),
        MSGS,
        {
          ...FIXED,
          feeMode: {
            type: 'feePayer',
            feePayer: payer.address,
            coSign: async ({ signDoc }) => payer.sign(signDocDigest(signDoc)),
          },
        },
      )

    await Promise.all([send(USER, PAYER), send(PAYER, USER)])
    expect(chain.accepted).toHaveLength(2)
  })
})

describe('simulateTransaction', () => {
  it('estimates the gas and the fee', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer()

    expect(
      await simulateTransaction(createContext(chain, signer), MSGS),
    ).toEqual({
      gasUsed: GAS_USED,
      gasLimit: 120_002n,
      gasWanted: 300_000_000n,
      fee: {
        gas: 120_002n,
        amount: [{ denom: 'inj', amount: '20400340000000' }],
      },
    })
    expect(signed).toEqual([])
  })

  it('rejects fee modes that can not be sent either', async () => {
    const chain = createChain()
    const feeMode: FeeMode = {
      type: 'feePayer',
      feePayer: USER.address,
      coSign: () => expect.unreachable(),
    }

    await expect(
      simulateTransaction(createContext(chain, directSigner()), MSGS, {
        feeMode,
      }),
    ).rejects.toThrow(ValidationError)
    expect(chain.calls).toEqual([])
  })

  it('falls back to the default gas price', async () => {
    const chain = createChain({
      GetEipBaseFee: () => {
        throw new RpcError('unknown service', 'UNIMPLEMENTED')
      },
    })
    const { fee } = await simulateTransaction(
      createContext(chain, directSigner()),
      MSGS,
      { gas: { adjustment: 1 } },
    )

    expect(fee.amount[0]?.amount).toBe('16000160000000')
  })

  it('adopts the sequence that the node expects', async () => {
    const chain = createChain()

    chain.user.pending = 8n
    await executeTransaction(createContext(chain, directSigner()), MSGS, POLL)

    expect(chain.count('Simulate')).toBe(2)
    expect(chain.count('BroadcastTx')).toBe(1)
    expect(sequencesOf(chain.accepted[0]!)).toEqual([8n])
  })
})

describe('broadcastRawTransaction', () => {
  it('sends the bytes as they are', async () => {
    const chain = createChain()
    const context = createContext(chain, directSigner())
    const signDoc = {
      accountNumber: 7n,
      chainId: NETWORK.chainId,
      bodyBytes: buildTxBody({ msgs: MSGS }),
      authInfoBytes: buildAuthInfo({
        fee: { gas: 1n, amount: [] },
        signerInfos: [
          { pubKey: USER.pubKey, sequence: 5n, signMode: 'direct' },
        ],
      }),
    }
    const txBytes = buildTxRaw({
      ...signDoc,
      signatures: [USER.sign(signDocDigest(signDoc))],
    })
    const handle = await broadcastRawTransaction(context, txBytes, {
      confirm: 'broadcast',
    })

    expect(handle.txHash).toBe(computeTxHash(txBytes))
    expect((await handle.waitForInclusion()).txHash).toBe(handle.txHash)

    await expect(broadcastRawTransaction(context, txBytes)).rejects.toThrow(
      SequenceMismatchError,
    )
    expect(chain.count('BroadcastTx')).toBe(2)
  })

  it('does not call a refused request ambiguous', async () => {
    const chain = createChain({
      BroadcastTx: () => {
        throw new RpcError('invalid transaction', 'INVALID_ARGUMENT')
      },
    })
    const error = await catchError(
      broadcastRawTransaction(
        createContext(chain, directSigner()),
        new Uint8Array(),
      ),
    )

    expect(error).toBeInstanceOf(GrpcTransportError)
  })

  it('wraps failures to see it in a block, except for the handle', async () => {
    const chain = createChain({
      BroadcastTx: () => ({ txResponse: { code: 0 } }),
    })
    const context = createContext(chain, directSigner())
    const txBytes = new Uint8Array([1])
    const txHash = computeTxHash(txBytes)
    const options = { ...POLL, timeout: 10 }
    const error = await catchError(
      broadcastRawTransaction(context, txBytes, options),
    )
    const handle = await broadcastRawTransaction(context, txBytes, {
      ...options,
      confirm: 'broadcast',
    })

    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
    expect(error).toMatchObject({ txHash, cause: { name: 'TimeoutError' } })
    await expect(handle.waitForInclusion({ timeout: 10 })).rejects.toThrow(
      TimeoutError,
    )
  })

  it('gives a broadcast a deadline', async () => {
    const chain = createChain()

    await broadcastRawTransaction(
      createContext(chain, directSigner()),
      new Uint8Array(),
    )
    expect(chain.calls[0]?.timeout).toBe(30_000)
  })
})

describe('waitForTransaction', () => {
  const HASH = 'AB'.repeat(32)

  it('gives up after the timeout, after a last look', async () => {
    vi.useFakeTimers()

    try {
      const chain = createChain()
      const onError = vi.fn()

      waitForTransaction(createContext(chain, directSigner()), `0x${HASH}`, {
        pollIntervalMs: 60_000,
        timeout: 20,
      }).catch(onError)

      await vi.advanceTimersByTimeAsync(19)
      expect(chain.count('GetTx')).toBe(1)
      expect(onError).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(chain.count('GetTx')).toBe(2)

      const [error] = onError.mock.lastCall!

      expect(error).toBeInstanceOf(TimeoutError)
      expect(error.txHash).toBe(HASH)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps polling through whatever may pass', async () => {
    const codes = [
      'UNKNOWN',
      'INTERNAL',
      'NOT_FOUND',
      'UNAVAILABLE',
      'DEADLINE_EXCEEDED',
    ]
    const count = codes.length
    const chain = createChain({
      GetTx: ({ hash }) => {
        const code = codes.shift()

        if (code) {
          throw new RpcError('failed', code)
        }

        return { txResponse: { txhash: hash, height: HEIGHT } }
      },
    })
    const receipt = await waitForTransaction(
      createContext(chain, directSigner()),
      HASH,
      POLL,
    )

    expect(receipt).toMatchObject({ txHash: HASH, height: HEIGHT })
    expect(chain.count('GetTx')).toBe(count + 1)
  })

  it.each(['INVALID_ARGUMENT', 'PERMISSION_DENIED', 'UNAUTHENTICATED'])(
    'stops when the node denies the request (%s)',
    async (code) => {
      const chain = createChain({
        GetTx: () => {
          throw new RpcError('failed', code)
        },
      })
      const error = await catchError(
        waitForTransaction(createContext(chain, directSigner()), HASH, POLL),
      )

      expect(error).toMatchObject({ code, txHash: HASH })
      expect(chain.count('GetTx')).toBe(1)
    },
  )

  it('stops when aborted', async () => {
    const chain = createChain()
    const controller = new AbortController()
    const error = catchError(
      waitForTransaction(createContext(chain, directSigner()), HASH, {
        pollIntervalMs: 60_000,
        signal: controller.signal,
      }),
    )

    await vi.waitFor(() => expect(chain.count('GetTx')).toBe(1))
    controller.abort()

    expect(await error).toMatchObject({ code: 'CANCELLED', txHash: HASH })
  })
})
