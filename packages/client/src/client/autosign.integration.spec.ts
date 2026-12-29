import { base64, bech32 } from '@scure/base'
import { keccak_256 } from '@noble/hashes/sha3'
import { utf8ToBytes } from '@noble/hashes/utils'
import { tx, authz } from '@injectivelabs/client/actions'
import { it, vi, expect, describe, afterEach } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { encodeProtoMsg } from '@injectivelabs/client/extension'
import { SendPreparedError } from '@injectivelabs/client/actions/tx'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import {
  autosign,
  memoryVault,
  indexedDbVault,
} from '@injectivelabs/client/autosign'
import { MsgDelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import { MsgGrantAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  buildTxRaw,
  buildTxBody,
  buildAuthInfo,
  ethToInjective,
  serializeStdSignDoc,
} from '@injectivelabs/client/encoding'
import {
  forkNetwork,
  createClient,
  ValidationError,
  createBaseClient,
  createLazySigner,
  AccountMismatchError,
  AutosignNotReadyError,
  AutosignIneligibleError,
} from '@injectivelabs/client'
import { encodeTransfer } from './testing.js'
import { createFakeIndexedDb } from '../autosign/testing.js'
import {
  HEIGHT,
  PRIMARY,
  SPONSOR,
  MSG_SEND,
  MSG_GRANT,
  createNode,
  decodeExec,
  MSG_REVOKE,
  toTypeUrls,
  PRIVATE_KEY,
  MSG_DELEGATE,
  createWallet,
  EXECUTE_COMPAT,
  GRANT_ALLOWANCE,
  isSignedByWallet,
  isSignedDirectly,
} from './fakeNode.js'
import type { AutosignOptions } from '@injectivelabs/client/autosign'
import type {
  Signer,
  FeeMode,
  OnTxRecovery,
  NetworkOverrides,
  LazySignerOptions,
} from '@injectivelabs/client'

const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const VALIDATOR = bech32.encode(
  'injvaloper',
  bech32.toWords(new Uint8Array(20).fill(2)),
)

const TRANSFER = encodeTransfer({ from: PRIMARY, to: RECIPIENT })
const DELEGATION = encodeProtoMsg({
  type: MsgDelegate,
  message: {
    delegatorAddress: PRIMARY,
    validatorAddress: VALIDATOR,
    amount: { denom: 'inj', amount: '2' },
  },
})
const SWAP = encodeProtoMsg({
  type: MsgExecuteContractCompat,
  message: {
    funds: '0',
    sender: PRIMARY,
    contract: CONTRACT,
    msg: '{"swap":{}}',
  },
})

const encodeAllowance = (grantee: string) =>
  encodeProtoMsg({
    type: MsgGrantAllowance,
    message: { grantee, granter: PRIMARY },
  })

const GRANTS: AutosignOptions['grants'] = [
  { authorization: { type: 'generic', msgTypeUrl: MSG_SEND } },
  {
    authorization: {
      type: 'contractExecutionCompat',
      grants: [
        {
          contract: CONTRACT,
          filter: { type: 'acceptedKeys', keys: ['swap'] },
          limit: { type: 'maxCalls', remaining: 10n },
        },
      ],
    },
  },
]

const connect = (
  { options }: ReturnType<typeof createNode>,
  autosignOptions?: Partial<AutosignOptions>,
) =>
  createBaseClient(options)
    .extend(tx())
    .extend(authz())
    .extend(autosign({ grants: GRANTS, ...autosignOptions }))

describe('the chain scopes with autosign', () => {
  it('signs with the session what it was granted, and the rest with the wallet', async () => {
    const node = createNode()
    const primary = createWallet()
    const readOnly = connect(node, {
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    })
    const client = readOnly.withSigner(primary.wallet)

    const { tx, sessionAddress } = await client.autosign.setup()

    expect(tx).toMatchObject({ height: HEIGHT, txHash: node.last().hash })
    expect(sessionAddress).not.toBe(PRIMARY)
    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_GRANT, MSG_GRANT])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect([...node.grants.keys()]).toEqual([
      `${PRIMARY} ${sessionAddress} ${MSG_SEND}`,
      `${PRIMARY} ${sessionAddress} ${EXECUTE_COMPAT}`,
    ])
    expect(await client.autosign.status()).toMatchObject({
      enabled: true,
      sessionAddress,
    })

    const { items } = await readOnly.authz
      .listGranterGrants({ granter: PRIMARY })
      .firstPage()

    expect(items.map(({ authorization }) => authorization)).toEqual(
      GRANTS.map(({ authorization }) => authorization),
    )

    await client.tx.send(encodeAllowance(sessionAddress))

    expect(toTypeUrls(node.last().msgs)).toEqual([GRANT_ALLOWANCE])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(primary.signTypedData).toHaveBeenCalledTimes(3)

    await client.tx.send(TRANSFER)

    const sent = decodeExec(node.last())

    expect(sent.grantee).toBe(sessionAddress)
    expect(toTypeUrls(sent.msgs)).toEqual([MSG_SEND])
    expect(MsgSend.fromBinary(sent.msgs[0]!.value)).toEqual({
      fromAddress: PRIMARY,
      toAddress: RECIPIENT,
      amount: [{ denom: 'inj', amount: '1' }],
    })

    await client.tx.send(SWAP)

    const executed = decodeExec(node.last())

    expect(executed.grantee).toBe(sessionAddress)
    expect(toTypeUrls(executed.msgs)).toEqual([EXECUTE_COMPAT])
    expect(
      MsgExecuteContractCompat.fromBinary(executed.msgs[0]!.value),
    ).toEqual({
      sender: PRIMARY,
      contract: CONTRACT,
      msg: '{"swap":{}}',
      funds: '0',
    })

    for (const transaction of node.accepted.slice(-2)) {
      expect(transaction.signedBy).toBe(sessionAddress)
      expect(transaction.feeGranter).toBe(PRIMARY)
      expect(isSignedDirectly(transaction)).toBe(true)
    }

    expect(primary.signTypedData).toHaveBeenCalledTimes(3)

    await client.tx.send(DELEGATION)

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_DELEGATE])
    expect(MsgDelegate.fromBinary(node.last().msgs[0]!.value)).toEqual({
      delegatorAddress: PRIMARY,
      validatorAddress: VALIDATOR,
      amount: { denom: 'inj', amount: '2' },
    })
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(primary.signTypedData).toHaveBeenCalledTimes(4)

    await client.autosign.revoke()

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_REVOKE, MSG_REVOKE])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(node.grants.size).toBe(0)
    expect(await client.autosign.getSessionAddress()).toBe(sessionAddress)
    expect(await client.autosign.status()).toMatchObject({
      enabled: false,
      needsSetup: true,
    })

    await client.tx.send(TRANSFER)

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_SEND])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
  })

  it('forgets the session key without revoking what it was granted', async () => {
    const node = createNode()
    const primary = createWallet()
    const vault = memoryVault()
    const client = connect(node, { vault }).withSigner(primary.wallet)
    const { sessionAddress } = await client.autosign.setup()

    await client.autosign.clearLocalKey()

    expect(await client.autosign.getSessionAddress()).toBeUndefined()
    expect(node.accepted).toHaveLength(1)
    expect(node.grants.size).toBe(2)

    await client.tx.send(TRANSFER)

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_SEND])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)

    expect(await client.autosign.setup()).toEqual({ sessionAddress })
    expect(node.accepted).toHaveLength(2)

    await client.tx.send(TRANSFER)

    expect(decodeExec(node.last()).grantee).toBe(sessionAddress)
    expect(isSignedDirectly(node.last())).toBe(true)
  })

  it('works with a direct signer and an ephemeral session key', async () => {
    const node = createNode()
    const client = connect(node, {
      derivation: { version: 'ephemeral' },
    }).withSigner(fromPrivateKey(PRIVATE_KEY))
    const { sessionAddress } = await client.autosign.setup()

    await client.tx.send(TRANSFER)
    await client.tx.send(DELEGATION)

    expect(node.accepted.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      sessionAddress,
      PRIMARY,
    ])
    expect(node.accepted.every(isSignedDirectly)).toBe(true)
  })
})

describe('onTxRecovery', () => {
  it('reports what the wallet and the session recovered from', async () => {
    const node = createNode()
    const primary = createWallet()
    const onTxRecovery = vi.fn<OnTxRecovery>()
    const client = createBaseClient({ ...node.options, onTxRecovery })
      .extend(tx())
      .extend(autosign({ grants: GRANTS }))
      .withSigner(primary.wallet)
    const { sessionAddress } = await client.autosign.setup()

    expect(onTxRecovery).not.toHaveBeenCalled()

    node.rejectNextSequence()
    await client.tx.send(TRANSFER, { signWith: 'wallet' })
    node.rejectNextSequence()
    await client.tx.send(TRANSFER)

    expect(node.accepted.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      PRIMARY,
      sessionAddress,
    ])
    expect(onTxRecovery.mock.calls).toMatchObject([
      [{ type: 'sequenceResync', address: PRIMARY, expectedSequence: 1n }],
      [
        {
          type: 'sequenceResync',
          address: sessionAddress,
          expectedSequence: 0n,
        },
      ],
    ])
  })
})

describe('signWith', () => {
  it('chooses the signer of each transaction', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = connect(node, {
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    }).withSigner(primary.wallet)
    const { sessionAddress } = await client.autosign.setup()

    await client.tx.send(encodeAllowance(sessionAddress))
    await client.tx.send(TRANSFER, { signWith: 'wallet' })

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_SEND])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(node.last().feeGranter).toBe('')

    await client.tx.send(TRANSFER, { signWith: 'session' })

    expect(decodeExec(node.last()).grantee).toBe(sessionAddress)
    expect(isSignedDirectly(node.last())).toBe(true)
    expect(node.last().feeGranter).toBe(PRIMARY)
  })

  it('never falls back to the wallet with `session`', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = connect(node).withSigner(primary.wallet)
    const catchError = (promise: Promise<unknown>): Promise<unknown> =>
      promise.then(
        () => expect.unreachable('Expected a rejection'),
        (error: unknown) => error,
      )
    const attempt = () => [
      client.tx.send(DELEGATION, { signWith: 'session' }),
      client.tx.simulate(DELEGATION, { signWith: 'session' }),
    ]

    for (const error of await Promise.all(attempt().map(catchError))) {
      expect(error).toBeInstanceOf(AutosignNotReadyError)
    }

    expect(primary.signTypedData).not.toHaveBeenCalled()

    await client.autosign.setup()
    primary.signTypedData.mockClear()

    for (const error of await Promise.all(attempt().map(catchError))) {
      expect(error).toBeInstanceOf(AutosignIneligibleError)
      expect(String(error)).toContain(MSG_DELEGATE)
    }

    expect(primary.signTypedData).not.toHaveBeenCalled()
    expect(node.accepted).toHaveLength(1)
  })

  it('asks the wallet even when nothing may fall back to it', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = connect(node, { onIneligible: 'throw' }).withSigner(
      primary.wallet,
    )

    await client.tx.send(DELEGATION, { signWith: 'wallet' })

    expect(isSignedByWallet(node.last(), primary)).toBe(true)
  })

  it('can not have the session manage its own grants', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = connect(node).withSigner(primary.wallet)
    const options = { signWith: 'session' } as const

    // @ts-expect-error the wallet signs it
    await expect(client.autosign.setup(options)).rejects.toThrow(
      ValidationError,
    )
    // @ts-expect-error the wallet signs it
    await expect(client.autosign.grant(options)).rejects.toThrow(
      ValidationError,
    )
    // @ts-expect-error the wallet signs it
    await expect(client.autosign.renew(options)).rejects.toThrow(
      ValidationError,
    )
    // @ts-expect-error the wallet signs it
    await expect(client.autosign.revoke({}, options)).rejects.toThrow(
      ValidationError,
    )
    expect(primary.signTypedData).not.toHaveBeenCalled()

    await client.autosign.setup({ signWith: 'wallet' })

    expect(isSignedByWallet(node.last(), primary)).toBe(true)
  })
})

describe('sendPrepared with the session', () => {
  const SESSION = { signWith: 'session' } as const
  const FEE_PAYER_SIGNATURE = new Uint8Array(64).fill(9)

  const connectSession = async (node: ReturnType<typeof createNode>) => {
    const primary = createWallet()
    const client = connect(node).withSigner(primary.wallet)
    const { sessionAddress } = await client.autosign.setup()
    const { pubKey } = await client.autosign.getSessionSigner()
    const exec = await client.authz.prepareExec({
      msgs: [TRANSFER],
      grantee: sessionAddress,
    })
    const feePayer = await fromPrivateKey('03'.repeat(32)).getAccount()

    primary.signTypedData.mockClear()
    node.calls.length = 0

    return {
      client,
      primary,
      sessionAddress,
      prepare: (sequence: bigint) =>
        buildTxRaw({
          signatures: [],
          bodyBytes: buildTxBody({ msgs: [exec] }),
          authInfoBytes: buildAuthInfo({
            fee: { amount: [], gas: 200_000n, payer: feePayer.address },
            signerInfos: [
              { pubKey, sequence, signMode: 'direct' },
              { sequence: 3n, signMode: 'direct', pubKey: feePayer.pubKey },
            ],
          }),
        }),
    }
  }

  const countLookups = ({ calls }: ReturnType<typeof createNode>): number =>
    calls.filter((method) => method === 'Account').length

  it.each([
    ['given', 8n, 0],
    ['looked up', undefined, 1],
  ])(
    'signs for the backend, with an account number that is %s',
    async (_case, accountNumber, lookups) => {
      const node = createNode()
      const { client, primary, prepare, sessionAddress } =
        await connectSession(node)

      await client.tx.sendPrepared(
        {
          accountNumber,
          txBytes: prepare(0n),
          feePayerSignature: FEE_PAYER_SIGNATURE,
        },
        SESSION,
      )

      expect(node.last().signedBy).toBe(sessionAddress)
      expect(isSignedDirectly(node.last())).toBe(true)
      expect(Uint8Array.from(node.last().signatures[1]!)).toEqual(
        FEE_PAYER_SIGNATURE,
      )
      expect(countLookups(node)).toBe(lookups)

      await client.tx.send(TRANSFER, SESSION)

      expect(node.last()).toMatchObject({
        sequence: 1n,
        signedBy: sessionAddress,
      })
      expect(countLookups(node)).toBe(lookups)
      expect(primary.signTypedData).not.toHaveBeenCalled()
    },
  )

  it('takes turns with the other transactions of the session', async () => {
    const node = createNode()
    let release = () => {}
    let hold: Promise<void> | undefined
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/BroadcastTx')) {
        await hold
      }

      return node.fetch(input, init)
    }
    const { client, prepare, sessionAddress } = await connectSession({
      ...node,
      options: { ...node.options, fetch },
    })

    hold = new Promise((resolve) => {
      release = resolve
    })

    const onStatus = vi.fn()
    const prepared = client.tx.sendPrepared(
      {
        accountNumber: 8n,
        txBytes: prepare(0n),
        feePayerSignature: FEE_PAYER_SIGNATURE,
      },
      { ...SESSION, onStatus },
    )

    await vi.waitFor(() =>
      expect(onStatus).toHaveBeenCalledWith({ stage: 'signing' }),
    )

    const onSendStatus = vi.fn()
    const sent = client.tx.send(TRANSFER, {
      ...SESSION,
      onStatus: onSendStatus,
    })

    await vi.waitFor(() => expect(node.calls).toContain('Simulate'))
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(onSendStatus).not.toHaveBeenCalled()

    release()

    const { txHash } = await prepared

    await sent

    expect(onStatus.mock.calls).toEqual([
      [{ stage: 'signing' }],
      [{ stage: 'broadcast', txHash }],
      [{ stage: 'included', txHash }],
    ])
    expect(
      node.accepted
        .filter(({ signedBy }) => signedBy === sessionAddress)
        .map(({ hash, sequence }) => [hash === txHash, sequence]),
    ).toEqual([
      [true, 0n],
      [false, 1n],
    ])
  })

  it('needs the key of the session on this device', async () => {
    const node = createNode()
    const { client, prepare } = await connectSession(node)

    await client.autosign.clearLocalKey()

    const error = await client.tx
      .sendPrepared(
        { txBytes: prepare(0n), feePayerSignature: FEE_PAYER_SIGNATURE },
        SESSION,
      )
      .catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(AutosignNotReadyError)
    expect(SendPreparedError.isError(error)).toBe(true)
    expect(node.calls).toEqual([])
  })
})

describe('autosign with a fee mode that can not work', () => {
  type Sign = () => Promise<never>

  const { getAccount } = fromPrivateKey(PRIVATE_KEY)
  const cosmosWallet = (sign: Sign): Signer => ({
    getAccount,
    signDirect: sign,
    signArbitrary: sign,
    type: 'cosmos-direct',
  })
  const aminoWallet = (sign: Sign): Signer => ({
    getAccount,
    signAmino: sign,
    signArbitrary: sign,
    type: 'cosmos-amino',
  })
  const evmWallet = (sign: Sign): Signer => ({
    ...fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }),
    signTypedData: sign,
  })
  const coSign = async () => new Uint8Array(64)

  it.each<[string, (sign: Sign) => Signer, FeeMode, NetworkOverrides?]>([
    [
      'a grant for an EIP-712 wallet',
      evmWallet,
      { type: 'feeGrant', granter: PRIMARY },
    ],
    ['delegation for an Amino wallet', aminoWallet, { type: 'feeDelegation' }],
    [
      'delegation without a service',
      cosmosWallet,
      { type: 'feeDelegation' },
      { endpoints: { web3Gateway: null } },
    ],
    [
      'the wallet as its own fee payer',
      cosmosWallet,
      { coSign, type: 'feePayer', feePayer: PRIMARY },
    ],
    [
      'a signature made in advance for unknown terms',
      cosmosWallet,
      {
        type: 'feePayer',
        feePayer: RECIPIENT,
        feePayerSignature: new Uint8Array(64),
      },
    ],
  ])(
    'asks for no signature with %s',
    async (_name, createSigner, feeMode, network) => {
      const sign = vi.fn(() => Promise.reject(new Error('Not used')))
      const { options } = createNode()
      const client = createBaseClient({
        ...options,
        signer: createSigner(sign),
        network: forkNetwork(options.network, network ?? {}),
      }).extend(autosign({ grants: GRANTS }))

      for (const run of [
        () => client.autosign.setup({ feeMode }),
        () => client.autosign.grant({ feeMode }),
        () => client.autosign.renew({ feeMode }),
        () => client.autosign.revoke({}, { feeMode }),
      ]) {
        await expect(run()).rejects.toThrow(ValidationError)
      }

      expect(sign).not.toHaveBeenCalled()
    },
  )

  it('goes on with another one', async () => {
    const node = createNode()
    const primary = createWallet()
    const client = createBaseClient({
      ...node.options,
      signer: primary.wallet,
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    }).extend(autosign({ grants: GRANTS }))

    await client.autosign.setup({ feeMode: { type: 'direct' } })

    expect(isSignedByWallet(node.last(), primary)).toBe(true)
  })
})

describe('the requests of a transaction', () => {
  const prepare = async () => {
    const node = createNode()
    const client = connect(node, {
      feeMode: { type: 'feeGrant' },
    }).withSigner(createWallet().wallet)

    await client.autosign.setup()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)

    return {
      node,
      client,
      countCalls: async (run: () => Promise<unknown>) => {
        node.calls.length = 0
        await run()

        return [...node.calls].sort()
      },
    }
  }

  const BROADCAST = { confirm: 'broadcast' } as const
  const FIXED_GAS = { ...BROADCAST, gas: { limit: 200_000n } }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('are five when it is cold, and two after that', async () => {
    const { node, client, countCalls } = await prepare()

    expect(await countCalls(() => client.tx.send(TRANSFER, BROADCAST))).toEqual(
      [
        'BroadcastTx',
        'GetEipBaseFee',
        'GranterGrants',
        'PrepareTxPrerequisites',
        'Simulate',
      ],
    )
    expect(node.last().feeGranter).toBe(SPONSOR)
    expect(await countCalls(() => client.tx.send(TRANSFER, BROADCAST))).toEqual(
      ['BroadcastTx', 'Simulate'],
    )
    expect(await countCalls(() => client.tx.send(TRANSFER, FIXED_GAS))).toEqual(
      ['BroadcastTx'],
    )
  })

  it('are two after a warm-up, and one with a fixed gas limit', async () => {
    const { node, client, countCalls } = await prepare()

    expect(await countCalls(() => client.autosign.warmUp())).toEqual([
      'GetEipBaseFee',
      'GranterGrants',
      'PrepareTxPrerequisites',
    ])
    expect(await countCalls(() => client.tx.send(TRANSFER, BROADCAST))).toEqual(
      ['BroadcastTx', 'Simulate'],
    )

    vi.setSystemTime(Date.now() + 60_000)
    await client.autosign.warmUp()

    expect(await countCalls(() => client.tx.send(TRANSFER, FIXED_GAS))).toEqual(
      ['BroadcastTx'],
    )
    expect(node.last().feeGranter).toBe(SPONSOR)
    expect(isSignedDirectly(node.last())).toBe(true)
  })

  it('do not read the grants again after a simulation', async () => {
    const { client, countCalls } = await prepare()

    await client.tx.simulate(TRANSFER)

    expect(
      await countCalls(() => client.tx.send(TRANSFER, BROADCAST)),
    ).not.toContain('GranterGrants')
  })
})

describe('a lazy signer', () => {
  const LOGIN = {
    message: { nonce: '1' },
    primaryType: 'Login',
    domain: { name: 'App' },
    types: { Login: [{ name: 'nonce', type: 'string' }] },
  }
  /** Not granted, and with an encoding for every type of signer. */
  const INELIGIBLE = encodeProtoMsg({
    type: MsgDelegate,
    aminoType: 'cosmos-sdk/MsgDelegate',
    message: {
      delegatorAddress: PRIMARY,
      validatorAddress: VALIDATOR,
      amount: { denom: 'inj', amount: '2' },
    },
  })

  const direct = fromPrivateKey(PRIVATE_KEY)
  const digest = fromPrivateKey(PRIVATE_KEY, { mode: 'digest' })
  const eip712 = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
  const { getPubKey: _getPubKey, ...eip712WithoutKey } = eip712

  const signArbitrary = async (
    _chainId: string,
    signer: string,
    data: string | Uint8Array,
  ): Promise<string> => {
    const bytes = typeof data === 'string' ? utf8ToBytes(data) : data
    const document = serializeStdSignDoc({
      memo: '',
      chain_id: '',
      sequence: '0',
      account_number: '0',
      fee: { gas: '0', amount: [] },
      msgs: [
        {
          type: 'sign/MsgSignData',
          value: { signer, data: base64.encode(bytes) },
        },
      ],
    })

    return base64.encode(await digest.signDigest(keccak_256(document)))
  }
  const amino: Signer = {
    signArbitrary,
    type: 'cosmos-amino',
    getAccount: direct.getAccount,
    signAmino: async (_address, signed) => ({
      signed,
      signature: await digest.signDigest(
        keccak_256(serializeStdSignDoc(signed)),
      ),
    }),
  }

  const createLazy = (
    wallet: Signer,
    options: Partial<LazySignerOptions> = {},
  ) => {
    const resolve = vi.fn(async () => wallet)

    return {
      resolve,
      signer: createLazySigner({
        resolve,
        address: PRIMARY,
        type: wallet.type,
        ...options,
      } as LazySignerOptions),
    }
  }

  it.each<[string, Signer]>([
    ['eip712', eip712],
    ['cosmos-direct', { ...direct, signArbitrary }],
    ['cosmos-amino', amino],
    ['digest', digest],
  ])(
    'goes on with the stored session of a %s wallet without waking it up',
    async (type, wallet) => {
      const node = createNode()
      const { factory } = createFakeIndexedDb()
      const load = (signer: Signer) =>
        createClient({ ...node.options, signer }).extend(
          autosign({
            grants: GRANTS,
            vault: indexedDbVault({ indexedDB: factory }),
            ...(type === 'digest' && { derivation: { version: 'ephemeral' } }),
          }),
        )
      const { sessionAddress } = await load(wallet).autosign.setup()

      const { signer, resolve } = createLazy(wallet)
      const client = load(signer)

      expect(await client.signer.getAddress()).toBe(PRIMARY)
      await client.autosign.warmUp()
      expect(await client.autosign.status()).toMatchObject({
        enabled: true,
        sessionAddress,
      })

      const session = await client.autosign.getSessionSigner()

      expect(session.address).toBe(sessionAddress)

      await client.tx.send(TRANSFER)

      expect(decodeExec(node.last()).grantee).toBe(sessionAddress)
      expect(isSignedDirectly(node.last())).toBe(true)

      const exec = await client.authz.prepareExec({
        msgs: [TRANSFER],
        grantee: sessionAddress,
      })

      await client.tx.sendPrepared(
        {
          txBytes: buildTxRaw({
            signatures: [],
            bodyBytes: buildTxBody({ msgs: [exec] }),
            authInfoBytes: buildAuthInfo({
              fee: { amount: [], gas: 200_000n },
              signerInfos: [
                { sequence: 1n, signMode: 'direct', pubKey: session.pubKey },
              ],
            }),
          }),
        },
        { signWith: 'session' },
      )

      expect(node.last()).toMatchObject({
        sequence: 1n,
        signedBy: sessionAddress,
      })
      expect(isSignedDirectly(node.last())).toBe(true)
      expect(resolve).not.toHaveBeenCalled()
    },
  )

  it.each<[string, Signer, Partial<LazySignerOptions>?]>([
    ['eip712', eip712],
    ['eip712 without a key', eip712WithoutKey],
    ['eip712 for any chain', eip712, { signsForAnyChain: true }],
    ['cosmos-direct', { ...direct, signArbitrary }],
    ['cosmos-amino', amino],
    ['digest', digest],
  ])(
    'wakes up the wallet for what only it can sign: %s',
    async (_name, wallet, options) => {
      const node = createNode()
      const { signer, resolve } = createLazy(wallet, options)
      const client = createClient({ ...node.options, signer }).extend(
        autosign({
          grants: GRANTS,
          ...(wallet.type === 'digest' && {
            derivation: { version: 'ephemeral' },
          }),
        }),
      )
      const expectWallet = async (run: () => Promise<unknown>) => {
        resolve.mockClear()

        const result = await run()

        expect(resolve).toHaveBeenCalled()

        return result
      }

      expect(
        await expectWallet(() =>
          client.signer.signMessage({ message: 'Sign in' }),
        ),
      ).toMatchObject({ address: PRIMARY })

      if (wallet.type === 'eip712' || wallet.type === 'digest') {
        expect(
          await expectWallet(() => client.signer.signTypedData(LOGIN)),
        ).toMatchObject({ address: PRIMARY })
      }

      await expectWallet(() => client.autosign.setup())
      await expectWallet(() => client.tx.send(INELIGIBLE))
      await expectWallet(() => client.tx.send(TRANSFER, { signWith: 'wallet' }))

      expect(
        node.accepted.map(({ msgs, signedBy }) => [
          signedBy,
          ...toTypeUrls(msgs),
        ]),
      ).toEqual([
        [PRIMARY, MSG_GRANT, MSG_GRANT],
        [PRIMARY, MSG_DELEGATE],
        [PRIMARY, MSG_SEND],
      ])
    },
  )

  it('sends nothing with another account than the one it was made for', async () => {
    const node = createNode()
    const other = fromPrivateKey('02'.repeat(32), { mode: 'eip712' })
    const signTypedData = vi.spyOn(other, 'signTypedData')
    const { signer } = createLazy(other)
    const client = connect(node).withSigner(signer)

    await expect(client.autosign.setup()).rejects.toThrow(AccountMismatchError)
    await expect(client.tx.send(TRANSFER)).rejects.toThrow(AccountMismatchError)
    expect(signTypedData).not.toHaveBeenCalled()
    expect(node.accepted).toEqual([])
  })
})
