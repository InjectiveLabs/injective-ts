import { it, vi, expect, describe } from 'vitest'
import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { RpcError, UnaryCall } from '@protobuf-ts/runtime-rpc'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { EthAccount } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { ExtensionOptionsWeb3Tx } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/tx_ext_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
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
  AutosignError,
  TransportError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  HttpTransportError,
  AutosignVaultError,
  SequenceMismatchError,
  AutosignNotReadyError,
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
  EncodedMsg,
  StdSignDoc,
  DigestSigner,
  Eip712Signer,
  SignDocBytes,
  TxStatusEvent,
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

const directSigner = (): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  getAccount: async () => account,
  signDirect: vi.fn(async (_address: string, signed: SignDocBytes) => ({
    signed,
    signature: USER.sign(signDocDigest(signed)),
  })),
})

const eip712Signer = (overrides: Partial<Eip712Signer> = {}) => {
  const signed: InjectiveTypedData[] = []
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

        const response = generated.O.create((await handler(request)) as object)

        return method.O.fromBinary(generated.O.toBinary(response))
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
    decorators: [],
    feeMode: { type: 'direct' },
    transports: {
      grpc: chain.transport,
      indexer: chain.transport,
      web3Gateway: gateway,
    },
  },
})

const feeOf = ({ authInfo }: DecodedTx) => authInfo.fee

const sequencesOf = ({ authInfo }: DecodedTx) =>
  authInfo.signerInfos.map(({ sequence }) => sequence)

const catchError = (promise: Promise<unknown>): Promise<any> =>
  promise.then(
    () => expect.unreachable('Expected a rejection'),
    (error) => error,
  )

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
      amount: [{ denom: 'inj', amount: `${120_002n * 170_000_000n}` }],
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
    const error = await catchError(
      executeTransaction(createContext(chain, directSigner()), MSGS, FIXED),
    )

    expect(error).toBeInstanceOf(SequenceMismatchError)
    expect(error).toMatchObject({ expectedSequence: 6n, gotSequence: 5n })
    expect(chain.count('BroadcastTx')).toBe(2)
  })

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

  it('resolves the timeout height when it is its turn', async () => {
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
    })

    expect(chain.count('BroadcastTx')).toBe(2)
    expect(chain.accepted[0]!.body.timeoutHeight).toBe(HEIGHT + 61n)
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

  it('rejects a transaction without messages', async () => {
    const context = createContext(createChain(), directSigner())

    await expect(executeTransaction(context, [])).rejects.toThrow(
      ValidationError,
    )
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

  it.each([
    [1337, 1337],
    [11155111, 11155111],
    [1, 11155111],
  ])('signs for the chain of the wallet (%i)', async (chainId, expected) => {
    const chain = createChain()
    const { signer, signed } = eip712Signer({ getChainId: async () => chainId })

    await executeTransaction(createContext(chain, signer), MSGS, FIXED)

    expect(signed[0]?.domain.chainId).toBe(expected)
    expect(chain.accepted[0]!.extension?.typedDataChainID).toBe(
      BigInt(expected),
    )
  })

  it('rejects an EIP-712 signature of another account', async () => {
    const chain = createChain()
    const { signer } = eip712Signer({
      signTypedData: async (typedData) =>
        bytesToHex(PAYER.signRecoverable(hashTypedData(typedData))),
    })

    await expect(
      executeTransaction(createContext(chain, signer), MSGS, FIXED),
    ).rejects.toThrow(SignerError)
    expect(chain.count('BroadcastTx')).toBe(0)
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

describe('TxWriteError', () => {
  it.each([
    AutosignError,
    AutosignVaultError,
    AutosignNotReadyError,
    AutosignIneligibleError,
  ])('includes %o', (ErrorClass) => {
    expect(TxWriteError.isError(new ErrorClass('x'))).toBe(true)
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

  it('uses the given granter', async () => {
    const chain = createChain()
    const { signer, signed } = eip712Signer()
    const feeMode = { type: 'feeGrant', granter: GRANTER.address } as const

    await executeTransaction(createContext(chain, signer), MSGS, {
      ...FIXED,
      feeMode,
    })

    expect(feeOf(chain.accepted[0]!)?.granter).toBe(GRANTER.address)
    expect(signed[0]?.message.context).not.toContain('granter')
  })

  it('has an allowance created when there is no granter', async () => {
    const chain = createChain()
    let isReady = false
    const gateway = createTransport({
      PrepareTxPrerequisites: () => {
        const response = isReady
          ? { feeGrant: { granterAddress: GRANTER.address } }
          : { retryAfterMs: 1n }

        isReady = true

        return response
      },
    })

    await executeTransaction(
      createContext(chain, directSigner(), gateway.transport),
      MSGS,
      { ...FIXED, feeMode: { type: 'feeGrant' } },
    )

    expect(gateway.count('PrepareTxPrerequisites')).toBe(2)
    expect(gateway.find('PrepareTxPrerequisites')).toMatchObject({
      schemaVersion: '1',
      requestFeeGrant: true,
      address: USER.address,
      chainId: NETWORK.chainId,
    })
    expect(feeOf(chain.accepted[0]!)?.granter).toBe(GRANTER.address)
  })

  it.each([
    ['there is none', { blockers: [{ code: 'FEE_GRANT_UNAVAILABLE' }] }],
    [
      'it does not cover the messages',
      {
        feeGrant: {
          granterAddress: GRANTER.address,
          allowedMessages: ['/cosmos.authz.v1beta1.MsgExec'],
        },
      },
    ],
  ])('falls back to delegation only on request, when %s', async (_, answer) => {
    const chain = createChain()
    const gateway = prerequisites(answer)
    const context = createContext(chain, directSigner(), gateway.transport)
    const options = { ...FIXED, confirm: 'broadcast' } as const

    await expect(
      executeTransaction(context, MSGS, {
        ...options,
        feeMode: { type: 'feeGrant' },
      }),
    ).rejects.toThrow(TransportError)

    const { txHash } = await executeTransaction(context, MSGS, {
      ...options,
      feeMode: { type: 'feeGrant', fallbackToDelegation: true },
    })

    expect(txHash).toBe('AB'.repeat(32))
    expect(gateway.count('BroadcastCosmosTx')).toBe(1)
    expect(chain.count('BroadcastTx')).toBe(0)
  })

  it('rejects EIP-712 V1 before asking for anything', async () => {
    const chain = createChain()
    const gateway = prerequisites({})
    const { signer, signed } = eip712Signer({ eip712Version: 'v1' })

    await expect(
      executeTransaction(
        createContext(chain, signer, gateway.transport),
        MSGS,
        { feeMode: { type: 'feeGrant', fallbackToDelegation: true } },
      ),
    ).rejects.toThrow(ValidationError)
    expect([...signed, ...chain.calls, ...gateway.calls]).toEqual([])
  })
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
      PrepareTx: ({ sequence, accountNumber, chainId, eip712Wrapper }) => {
        const build =
          eip712Wrapper === 'v1'
            ? buildEip712V1TypedData
            : buildEip712V2TypedData
        const typedData = build({
          sequence,
          msgs: MSGS,
          accountNumber,
          chainId: NETWORK.chainId,
          typedDataChainId: Number(chainId),
          fee: { gas: 1n, amount: [], payer: PAYER.address },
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

  it.each([
    [{ chain_id: 'injective-1' }, 'chain id'],
    [{ account_number: '8' }, 'account number'],
    [{ sequence: '6' }, 'sequence'],
  ])('signs nothing that was not asked for (%o)', async (changes, name) => {
    const prepare = createEvmGateway()
    const tamper = (response: any, isV1: boolean) => {
      const typedData = JSON.parse(response.data)
      const { message } = typedData

      return {
        ...response,
        data: JSON.stringify({
          ...typedData,
          message: isV1
            ? { ...message, ...changes }
            : {
                ...message,
                context: JSON.stringify({
                  ...JSON.parse(message.context),
                  ...changes,
                }),
              },
        }),
      }
    }

    for (const eip712Version of ['v1', 'v2'] as const) {
      const chain = createChain()
      const gateway = createEvmGateway({
        PrepareTx: (request) =>
          tamper(prepare.handlers.PrepareTx!(request), eip712Version === 'v1'),
      })
      const { signer, signed } = eip712Signer({ eip712Version })
      const error = await catchError(
        executeTransaction(
          createContext(chain, signer, gateway.transport),
          MSGS,
          { ...FIXED, feeMode },
        ),
      )

      expect(error).toBeInstanceOf(UnexpectedResponseError)
      expect(error.message).toContain(`another ${name}`)
      expect(signed).toEqual([])
      expect(gateway.count('BroadcastTx')).toBe(0)
    }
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

  it('signs neither other messages nor with other types', async () => {
    const chain = createChain()
    const prepare = createEvmGateway()
    const change = (update: (typedData: any) => object) =>
      createEvmGateway({
        PrepareTx: (request) => {
          const response: any = prepare.handlers.PrepareTx!(request)
          const typedData = JSON.parse(response.data)

          return {
            ...response,
            data: JSON.stringify({ ...typedData, ...update(typedData) }),
          }
        },
      })
    const { signer, signed } = eip712Signer()
    const send = (gateway: ReturnType<typeof createTransport>) =>
      executeTransaction(
        createContext(chain, signer, gateway.transport),
        MSGS,
        { ...FIXED, feeMode, confirm: 'broadcast' },
      )
    const drain = change(({ message }) => ({
      message: {
        ...message,
        msgs: message.msgs.replace(GRANTER.address, PAYER.address),
      },
    }))
    const error = await catchError(send(drain))

    expect(error).toBeInstanceOf(UnexpectedResponseError)
    expect(error.message).toContain('another message')
    expect(signed).toEqual([])

    await send(change(() => ({ types: {}, primaryType: 'Permit' })))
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
    ['v1', 27],
    ['v1', 28],
    ['v1', 0],
    ['v1', 1],
    ['v2', 27],
    ['v2', 28],
    ['v2', 0],
    ['v2', 1],
  ] as const)(
    'sends the recovery id of an EIP-712 %s payer as 0 or 1, given %i',
    async (eip712Version, v) => {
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
          withRecoveryId(original, () => v % 27),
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
        amount: [{ denom: 'inj', amount: `${120_002n * 170_000_000n}` }],
      },
    })
    expect(signed).toEqual([])
  })

  it('rejects fee modes that can not be sent either', async () => {
    const chain = createChain()
    const v1 = eip712Signer({ eip712Version: 'v1' }).signer
    const cases: readonly (readonly [Signer, FeeMode])[] = [
      [v1, { type: 'feeGrant', granter: GRANTER.address }],
      [
        directSigner(),
        {
          type: 'feePayer',
          feePayer: USER.address,
          coSign: () => expect.unreachable(),
        },
      ],
    ]

    for (const [signer, feeMode] of cases) {
      await expect(
        simulateTransaction(createContext(chain, signer), MSGS, { feeMode }),
      ).rejects.toThrow(ValidationError)
    }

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

    expect(fee.amount[0]?.amount).toBe(`${GAS_USED * 160_000_000n}`)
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
