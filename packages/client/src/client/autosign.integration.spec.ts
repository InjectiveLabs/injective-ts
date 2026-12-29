import { bech32 } from '@scure/base'
import { tx, authz } from '@injectivelabs/client/actions'
import { it, vi, expect, describe, afterEach } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { ethToInjective } from '@injectivelabs/client/encoding'
import { encodeProtoMsg } from '@injectivelabs/client/extension'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { MsgDelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import { MsgGrantAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  forkNetwork,
  ValidationError,
  createBaseClient,
  AutosignNotReadyError,
  AutosignIneligibleError,
} from '@injectivelabs/client'
import { encodeTransfer } from './testing.js'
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
import type { Signer, FeeMode, NetworkOverrides } from '@injectivelabs/client'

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
