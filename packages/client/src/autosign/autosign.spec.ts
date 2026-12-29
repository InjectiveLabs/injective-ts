import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { verifyMessage, verifyTypedData } from 'viem'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import { MsgExecuteContract } from '@injectivelabs/core-proto-ts-v2/generated/cosmwasm/wasm/v1/tx_pb'
import {
  TxRaw,
  TxBody,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  MsgExec,
  MsgRevoke,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { GenericAuthorization as GenericAuthorizationPb } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { bytesToHex } from '../encoding/hex.js'
import { tx, send } from '../actions/tx/index.js'
import { authz } from '../actions/authz/index.js'
import { createGrantCache } from './grantCache.js'
import { toSessionAddress } from './derivation.js'
import { fromPrivateKey } from '../signers/local.js'
import { mainnet, testnet } from '../types/index.js'
import { hashTypedData } from '../encoding/eip712.js'
import { createBaseClient } from '../client/index.js'
import { defineExtension } from '../extension/index.js'
import { encodeProtoMsg } from '../encoding/encodeProtoMsg.js'
import { createAuthzChain, createFakeIndexedDb } from './testing.js'
import { FIXED_TX, catchError, createTestChain } from '../actions/testing.js'
import {
  ethToInjective,
  injectiveToEth,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import {
  autosign,
  diffGrants,
  GrantError,
  memoryVault,
  WarmUpError,
  prepareRevokes,
  indexedDbVault,
  deriveAutosignKey,
  buildAutosignPayload,
  checkMsgsEligibility,
  buildAutosignTypedData,
  deriveAutosignKeyFromSignature,
} from './index.js'
import {
  ChainError,
  SignerError,
  TimeoutError,
  AutosignError,
  ValidationError,
  GrpcTransportError,
  AutosignVaultError,
  AccountMismatchError,
  AutosignNotReadyError,
  AmbiguousBroadcastError,
  AutosignIneligibleError,
} from '../errors/index.js'
import type { GrantCache } from './grantCache.js'
import type { RpcHandler } from '../actions/testing.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type {
  Signer,
  TxReceipt,
  EncodedMsg,
  SdkMsgLike,
  BroadcastHandle,
  InjectiveTypedData,
} from '../types/index.js'
import type {
  KeyVault,
  AutosignSetup,
  AutosignOptions,
  AutosignGrantSpec,
  DeterministicAutosignDerivation,
} from './index.js'
import type {
  AuthorizationInput,
  ContractGrantLimit,
  DecodedAuthorization,
  GenericAuthorization,
  DecodedContractGrantFilter,
  DecodedContractExecutionCompatAuthorization,
} from '../actions/authz/index.js'

const PRIMARY_KEY = `0x${'11'.repeat(32)}`
const OTHER_KEY = `0x${'22'.repeat(32)}`
const evmSigner = fromPrivateKey(PRIMARY_KEY, { mode: 'eip712' })
const otherEvmSigner = fromPrivateKey(OTHER_KEY, { mode: 'eip712' })
const PRIMARY = ethToInjective(await evmSigner.getAddress())
const OTHER_PRIMARY = ethToInjective(await otherEvmSigner.getAddress())
const SESSION = ethToInjective(`0x${'44'.repeat(20)}`)
const RECIPIENT = ethToInjective(`0x${'55'.repeat(20)}`)
const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const RFQ_CONTRACT = ethToInjective(`0x${'66'.repeat(20)}`)
const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend'
const MSG_EXEC = '/cosmos.authz.v1beta1.MsgExec'
const MSG_GRANT = '/cosmos.authz.v1beta1.MsgGrant'
const MSG_REVOKE = '/cosmos.authz.v1beta1.MsgRevoke'
const MSG_DELEGATE = '/cosmos.staking.v1beta1.MsgDelegate'
const EXECUTE = '/cosmwasm.wasm.v1.MsgExecuteContract'
const EXECUTE_COMPAT = '/injective.wasmx.v1.MsgExecuteContractCompat'

const DAY_MS = 24 * 3600 * 1000
const NOW = Date.parse('2030-01-01T00:00:00Z')

const generic = (msgTypeUrl: string): GenericAuthorization => ({
  type: 'generic',
  msgTypeUrl,
})

const compat = (
  limit: ContractGrantLimit,
  filter: DecodedContractGrantFilter = { type: 'allowAll' },
  contract: string = CONTRACT,
): DecodedContractExecutionCompatAuthorization => ({
  type: 'contractExecutionCompat',
  grants: [{ contract, limit, filter }],
})

const calls = (remaining: bigint): ContractGrantLimit => ({
  type: 'maxCalls',
  remaining,
})

const SEND_GRANTS: AutosignGrantSpec[] = [{ authorization: generic(MSG_SEND) }]

const encodeSend = (fromAddress: string = PRIMARY): EncodedMsg =>
  encodeProtoMsg({
    type: MsgSend,
    eip712V1FieldTypes: {},
    aminoType: 'cosmos-sdk/MsgSend',
    message: {
      fromAddress,
      toAddress: RECIPIENT,
      amount: [{ denom: 'inj', amount: '5' }],
    },
  })

const SEND_MSG = encodeSend()

const encodeExecute = (
  msg: object,
  { inj = 0n, isCompat = true, contract = CONTRACT } = {},
): EncodedMsg => {
  const json = JSON.stringify(msg)
  const execution = { contract, sender: PRIMARY }

  return isCompat
    ? encodeProtoMsg({
        type: MsgExecuteContractCompat,
        message: {
          ...execution,
          msg: json,
          funds: inj > 0n ? `${inj}inj` : '0',
        },
      })
    : encodeProtoMsg({
        type: MsgExecuteContract,
        message: {
          ...execution,
          msg: utf8ToBytes(json),
          funds: inj > 0n ? [{ denom: 'inj', amount: inj.toString() }] : [],
        },
      })
}

const toSdkMsg = ({ value, typeUrl }: EncodedMsg): SdkMsgLike => ({
  toBinary: () => value,
  toWeb3Gw: () => ({ from: PRIMARY }),
  toDirectSign: () => ({ type: typeUrl, message: {} }),
  // Only throws for a way of signing that the session does not use.
  toAmino: () => {
    throw new Error('Not supported')
  },
})

const daysFromNow = (days: number): Date => new Date(NOW + days * DAY_MS)

const VECTOR_B = {
  payload: `truecurrent session key v1 | internal | ${PRIMARY}`,
  signature:
    '0xdecf776f660581033fa35cc2ccc00cbf4cc6d6c1980ad977a00e7b6c7cb9fe547f40352c9f5ed3c40c40e3a5fcbb1c4eb5865a8bb8cd63b2bdb97164768bfd0f1c',
}

describe('v1 derivation', () => {
  it.each([
    {
      name: 'A: the fixture of True Current',
      payload:
        'truecurrent session key v1 | devnet | inj1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqe2hm49',
      signature:
        '0x6b285a39a296e7e90e993d8bc3f5967888c771cd374157dfdc6bb6d43ec74bf47df04fa479da859f3be210615d3db1ac5631417301bd15ebd6ad911d0b4c8744',
      key: '0xeb5e6fcf638bf39720c39cfaba59359b5330dddc3a3dc7d810b35d81846b1583',
      address: 'inj1c7dw0n966jy05eryyzf6uz77gx8vyu2pm3dxk2',
    },
    {
      name: 'C: another v byte',
      payload: VECTOR_B.payload,
      signature: VECTOR_B.signature.replace(/1c$/, '01'),
      key: '0x2982dba8ccc0c5c0f313b464b99d14cbb6520310f72e400255839dd0e13ed76a',
      address: 'inj1kdm4ygvpvvemscfqs6gce6s5gdh8qscmfqydux',
    },
    {
      name: 'G: base64',
      payload: VECTOR_B.payload,
      signature:
        '9M8M/rNF+I3fX6jMix6g4vE9CDcRv63J57b1qlZ9iax+y3m422YxZPh3XSa2rYFit2pDuZeLwXUQ6KvO5AU/bg==',
      key: '0xaa5c1e2f632945446d71be47f546090f70a2aec5ac21a6e22d31a75c175a08a0',
      address: 'inj1qgu335dmzn6w694auqawh9xrfj6pyhln7cf2hl',
    },
  ])('matches vector $name', ({ key, address, ...params }) => {
    const privateKey = deriveAutosignKeyFromSignature(params)

    expect(bytesToHex(privateKey)).toBe(key)
    expect(toSessionAddress(privateKey)).toBe(address)
  })

  it.each([
    {
      name: 'B',
      network: 'internal',
      domainName: 'TrueCurrent',
      digest:
        '0x2c02bf81ec30e03ad6fb08e9a675236d4b4fe4e1c8a687cac4a9b3e5126c0039',
      signature: VECTOR_B.signature,
      key: '0x9761330334f595fceed113a47330a05418b93302c176deb66de7faad3c71aa39',
      address: 'inj1kct2ux9snl5l2y7lr648d8uhk3ncu4zr9fltmm',
    },
    {
      name: 'D',
      network: 'mainnet',
      domainName: 'TrueCurrent',
      digest:
        '0x17dd89ace1ab46c325197c976f59016dda66e572f9530ffd013c5db4e822eced',
      signature:
        '0xfc1a5ac59d7fd0264f66d85ba4077cec8a7f7e2c518d3e71de89e2cd6ef0478b26e426714a350c618d9820840157a3169bf7581faa8dba563272b426fa6defbd1b',
      key: '0xc988b5a4365eee0202bd69178d13172577637f3fb807dad869e0dac61d47c2ca',
      address: 'inj1v6pz7k6mcmvh9k5244q0xe42ll7pta2famvy5j',
    },
    {
      name: 'E',
      network: 'mainnet',
      domainName: 'Injective',
      digest:
        '0xfc6597b4f1c66bd9b17a5813b86db5bb8523f252a0d44177f3f3721122f1694b',
      signature:
        '0xc11e5361ed52738094e4d56bc65adc0d26086aad59ab1696b904eaecf49509035237c631cfda2932b07c1ac39ccde9de3cee059142351607b01566984d2ca64f1b',
      key: '0xef9e4777c49a32fba50b25fb2045d45231acb39b0b37e09d292575d6a646359a',
      address: 'inj1kfn6753f9w7u9ztylh67c2fq6dcva3m8padtjq',
    },
    {
      name: 'F',
      network: 'testnetSentry',
      domainName: 'TrueCurrent',
      digest:
        '0xe9b6a77d9dd6f16b37ae1ee2c5432262ca492b4ab696d3516ab0bab41b91f89e',
      signature:
        '0x3c6089da1275c04502cfdf733d3748591792e16e239fce6e7533f3e65dc0084b61ca6b2873d71c90e221ce531e556bbe1741a9f4a144a66ba30aa61bb7d884ad1b',
      key: '0x0477aef11454fb8731addd02ae49aea6a59aeb049c963782f7fa5acdc8e27dda',
      address: 'inj1t4a36kujt5hylf50cg5tr4tr7t6l0t7kxgt9xu',
    },
  ])(
    'matches vector $name from the wallet to the key',
    async ({ key, digest, address, network, signature, domainName }) => {
      const signTypedData = vi.fn(evmSigner.signTypedData)
      const client = createBaseClient({
        signer: { ...evmSigner, signTypedData },
      })
      const derived = await deriveAutosignKey(client, {
        network,
        domainName,
        product: 'truecurrent',
      })
      const [typedData] = signTypedData.mock.calls[0]!

      expect(bytesToHex(hashTypedData(typedData))).toBe(digest)
      expect(await signTypedData.mock.results[0]!.value).toBe(signature)
      expect(bytesToHex(derived.privateKey)).toBe(key)
      expect(derived).toMatchObject({
        primaryAddress: PRIMARY,
        sessionAddress: address,
      })
    },
  )

  it.each([
    [
      'truecurrent session key v1 | devnet | inj1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqe2hm49',
      '0x6b285a39a296e7e90e993d8bc3f5967888c771cd374157dfdc6bb6d43ec74bf47df04fa479da859f3be210615d3db1ac5631417301bd15ebd6ad911d0b4c8744',
      '0xc9465698d78b23f75a5b81f40bc9ffaf383916ba472186d68bee6d4a9ec19dde',
    ],
    [
      VECTOR_B.payload,
      VECTOR_B.signature,
      '0xa3d9806c4377ab648821c1a35015acf045e045f78db6510763a77107929087a8',
    ],
  ])('falls back to index 1 for %s', (payload, signature, key) => {
    vi.spyOn(secp256k1.utils, 'isValidPrivateKey').mockReturnValueOnce(false)

    expect(
      bytesToHex(deriveAutosignKeyFromSignature({ payload, signature })),
    ).toBe(key)
  })

  it('gives up after ten invalid keys', async () => {
    const isValid = vi
      .spyOn(secp256k1.utils, 'isValidPrivateKey')
      .mockReturnValue(false)

    expect(() => deriveAutosignKeyFromSignature(VECTOR_B)).toThrow(
      AutosignError,
    )
    expect(isValid).toHaveBeenCalledTimes(10)
  })

  it.each(['', '0x'])('rejects the empty signature "%s"', (signature) => {
    expect(() =>
      deriveAutosignKeyFromSignature({ signature, payload: 'payload' }),
    ).toThrow(SignerError)
  })
})

const DIRECT_SIGNER = fromPrivateKey(PRIMARY_KEY)
const DIGEST_SIGNER = fromPrivateKey(PRIMARY_KEY, { mode: 'digest' })

describe('signers', () => {
  it.each(['cosmos-direct', 'cosmos-amino'] as const)(
    'asks a %s wallet for a signature of the text',
    async (type) => {
      const signature =
        '9M8M/rNF+I3fX6jMix6g4vE9CDcRv63J57b1qlZ9iax+y3m422YxZPh3XSa2rYFit2pDuZeLwXUQ6KvO5AU/bg=='
      const signArbitrary = vi.fn(async () => signature)
      const signer = { ...DIRECT_SIGNER, type, signArbitrary } as Signer
      const { sessionAddress } = await deriveAutosignKey(
        createBaseClient({ signer }),
        { product: 'truecurrent', network: 'internal' },
      )

      expect(signArbitrary).toHaveBeenCalledWith(
        mainnet.chainId,
        PRIMARY,
        VECTOR_B.payload,
      )
      expect(sessionAddress).toBe('inj1qgu335dmzn6w694auqawh9xrfj6pyhln7cf2hl')
    },
  )

  it.each([
    ['a wallet without signArbitrary', DIRECT_SIGNER],
    ['a digest signer', DIGEST_SIGNER],
  ])('explains what to do with %s', async (_name, signer: Signer) => {
    const error = await catchError(() =>
      deriveAutosignKey(createBaseClient({ signer })),
    )

    expect(error).toBeInstanceOf(SignerError)
    expect(String(error)).toMatch(/signArbitrary.*ephemeral/)
  })

  it('rejects what another account of an EVM wallet signed', async () => {
    const vault = memoryVault()
    const client = createClient(
      createAuthzChain(),
      { vault },
      { ...evmSigner, signTypedData: otherEvmSigner.signTypedData },
    )

    for (const run of [
      () => deriveAutosignKey(client),
      () => client.autosign.deriveKey(),
      () => client.autosign.setup(GRANT_TX),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(AccountMismatchError)
      expect(error).toMatchObject({
        actualAddress: OTHER_PRIMARY,
        expectedAddress: PRIMARY,
      })
    }

    expect(await client.autosign.getSessionAddress()).toBeUndefined()
  })

  it('derives no key for a wallet that can not send the grants', async () => {
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createClient(
      createAuthzChain(),
      { vault: memoryVault() },
      { ...evmSigner, signTypedData, getChainId: async () => 5 },
    )
    const error = await catchError(() => client.autosign.setup(GRANT_TX))

    expect(error).toMatchObject({ name: 'WrongChainError', walletChainId: 5 })
    expect(signTypedData).not.toHaveBeenCalled()
  })

  it.each(['cosmos-direct', 'cosmos-amino'] as const)(
    'rejects a %s wallet that changes its account while it signs',
    async (type) => {
      let account = await DIRECT_SIGNER.getAccount()
      const signer = {
        ...DIRECT_SIGNER,
        type,
        getAccount: async () => account,
        signArbitrary: async () => {
          account = await fromPrivateKey(OTHER_KEY).getAccount()

          return 'AAAA'
        },
      } as Signer
      const error = await catchError(() =>
        deriveAutosignKey(createBaseClient({ signer })),
      )

      expect(error).toBeInstanceOf(AccountMismatchError)
      expect(error).toMatchObject({
        actualAddress: OTHER_PRIMARY,
        expectedAddress: PRIMARY,
      })
    },
  )

  it.each([undefined, new Uint8Array(65)])(
    'rejects the signature %s, which is no text',
    async (signature) => {
      const signers = [
        { ...evmSigner, signTypedData: async () => signature },
        { ...DIRECT_SIGNER, signArbitrary: async () => signature },
      ] as unknown as Signer[]

      for (const signer of signers) {
        await expect(
          deriveAutosignKey(createBaseClient({ signer })),
        ).rejects.toThrow(SignerError)
      }

      expect(() =>
        deriveAutosignKeyFromSignature({
          payload: 'payload',
          signature: signature as never,
        }),
      ).toThrow(SignerError)
    },
  )

  it('rejects a signature that is none', async () => {
    const signer = {
      ...evmSigner,
      signTypedData: async () => '0x1234' as const,
    }

    await expect(
      deriveAutosignKey(createBaseClient({ signer })),
    ).rejects.toThrow(SignerError)
  })
})

describe('v2 derivation', () => {
  const derive = async (
    derivation: DeterministicAutosignDerivation,
    network = mainnet,
  ) =>
    (
      await deriveAutosignKey(
        createBaseClient({ network, signer: evmSigner }),
        { derivation },
      )
    ).sessionAddress

  it('can be signed whatever chain the wallet is connected to', async () => {
    const connectedChainId = 1
    const signTypedData = vi.fn(async (typedData: InjectiveTypedData) => {
      const { chainId = connectedChainId } = typedData.domain

      if (Number(chainId) !== connectedChainId) {
        throw new Error(`Expected chain ${connectedChainId}`)
      }

      return evmSigner.signTypedData(typedData)
    })
    const v2 = { version: 'v2', origin: 'https://a.example' } as const
    const { sessionAddress } = await deriveAutosignKey(
      createBaseClient({ signer: { ...evmSigner, signTypedData } }),
      { derivation: v2 },
    )

    expect(signTypedData).toHaveBeenCalledTimes(1)
    expect(sessionAddress).toBe(await derive(v2))
  })

  it('depends on the origin and on the chain', async () => {
    const v2 = { version: 'v2', origin: 'https://a.example' } as const
    const address = 'inj14k8edtx7n2896y6azwzxftmfdmq485yl59tdq6'

    expect(await derive(v2)).toBe(address)
    expect(await derive({ ...v2, origin: 'https://b.example' })).not.toBe(
      address,
    )
    expect(await derive(v2, testnet)).not.toBe(address)
  })

  it('shows the origin and the chain in the text', () => {
    expect(
      buildAutosignPayload({
        version: 'v2',
        origin: 'https://a.example',
        injectiveAddress: PRIMARY,
        chainId: mainnet.chainId,
      }),
    ).toBe(
      `injective session key v2 | injective-1 | https://a.example | ${PRIMARY}`,
    )
  })
})

describe('derivation input', () => {
  const v1 = { network: 'mainnet', injectiveAddress: PRIMARY }
  const v2 = {
    version: 'v2',
    origin: 'https://a.example',
    injectiveAddress: PRIMARY,
    chainId: mainnet.chainId,
  } as const

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['no network', { injectiveAddress: PRIMARY }],
    ['an empty network', { ...v1, network: '' }],
    ['an empty product', { ...v1, product: '' }],
    ['an invalid address', { ...v1, injectiveAddress: 'inj1' }],
    ['an unknown version', { ...v1, version: 'v3' }],
    ['an empty origin', { ...v2, origin: '' }],
    ['no chain', { ...v2, chainId: undefined }],
  ])('rejects a payload with %s', (_name, params) => {
    expect(() => buildAutosignPayload(params as never)).toThrow(ValidationError)
  })

  it('has the same payload for each form of the address', () => {
    expect(
      buildAutosignPayload({
        ...v1,
        injectiveAddress: injectiveToEth(PRIMARY),
      }),
    ).toBe(buildAutosignPayload(v1))
  })

  it('rejects typed data without a text', () => {
    expect(() => buildAutosignTypedData({ payload: '' })).toThrow(
      ValidationError,
    )
    expect(() => buildAutosignTypedData(undefined as never)).toThrow(
      ValidationError,
    )
  })

  it.each<[string, unknown]>([
    ['an empty product', { product: '' }],
    ['an empty network', { network: '' }],
    ['an empty domain name', { domainName: '' }],
    ['an empty origin', { derivation: { version: 'v2', origin: '' } }],
    ['no origin', { derivation: { version: 'v2' } }],
    ['an ephemeral key', { derivation: { version: 'ephemeral' } }],
  ])('rejects %s before it asks the wallet', async (_name, request) => {
    const getAddress = vi.fn(evmSigner.getAddress)
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createBaseClient({
      signer: { ...evmSigner, getAddress, signTypedData },
    })

    await expect(deriveAutosignKey(client, request as never)).rejects.toThrow(
      ValidationError,
    )
    expect(getAddress).not.toHaveBeenCalled()
    expect(signTypedData).not.toHaveBeenCalled()
  })
})

const VAULT_KEY = {
  product: 'truecurrent',
  network: 'internal',
  primaryAddress: PRIMARY,
}
const STORAGE_KEY = `truecurrent:internal:autosign:v1:${PRIMARY}`

const createEntry = () => {
  const privateKey = new Uint8Array(32).fill(7)

  return {
    privateKey,
    primaryAddress: PRIMARY,
    sessionAddress: toSessionAddress(privateKey),
  }
}

const createIndexedDbVault = () => {
  const { factory, databases } = createFakeIndexedDb()

  return {
    databases,
    vault: indexedDbVault({ indexedDB: factory }),
    records: () =>
      databases.get('injective-autosign')!.stores.get('keys')!.records,
  }
}

it('does not take a key for corrupt when it can not decrypt at all', async () => {
  const { factory } = createFakeIndexedDb()

  await indexedDbVault({ indexedDB: factory }).set(VAULT_KEY, createEntry())

  const insecure = indexedDbVault({ indexedDB: factory, crypto: {} as Crypto })

  expect(await catchError(() => insecure.get(VAULT_KEY))).toMatchObject({
    name: 'AutosignVaultError',
    isCorrupt: false,
  })
})

describe.each([
  ['memoryVault', memoryVault],
  ['indexedDbVault', () => createIndexedDbVault().vault],
])('%s', (_name, createVault: () => KeyVault) => {
  it('is not affected by changes to the bytes', async () => {
    const vault = createVault()
    const entry = createEntry()
    const expected = entry.privateKey.slice()

    await vault.set(VAULT_KEY, entry)
    entry.privateKey.fill(0)

    const first = await vault.get(VAULT_KEY)

    expect(first?.privateKey).toEqual(expected)
    first?.privateKey.fill(0)
    expect((await vault.get(VAULT_KEY))?.privateKey).toEqual(expected)
  })

  it('keeps when an entry was created', async () => {
    const vault = createVault()
    const clock = vi.spyOn(Date, 'now')

    clock.mockReturnValue(1000)
    await vault.set(VAULT_KEY, createEntry())
    clock.mockReturnValue(2000)
    await vault.set(VAULT_KEY, createEntry())

    expect(await vault.get(VAULT_KEY)).toEqual({
      ...createEntry(),
      createdAt: 1000,
      updatedAt: 2000,
    })
  })

  it('separates products, networks and wallets, and deletes', async () => {
    const vault = createVault()
    const others = [
      { ...VAULT_KEY, product: 'other' },
      { ...VAULT_KEY, network: 'other' },
      { ...VAULT_KEY, primaryAddress: OTHER_PRIMARY },
    ]

    await vault.set(VAULT_KEY, createEntry())

    for (const other of others) {
      expect(await vault.get(other)).toBeUndefined()
      await vault.delete(other)
      await vault.set(other, createEntry())
    }

    await vault.delete(VAULT_KEY)
    expect(await vault.get(VAULT_KEY)).toBeUndefined()
    expect(await vault.get(others[0]!)).toBeDefined()

    await vault.clear()
    expect(await vault.get(others[0]!)).toBeUndefined()
  })
})

describe('indexedDbVault', () => {
  it('has the layout of True Current', async () => {
    const { vault, records, databases } = createIndexedDbVault()
    const entry = createEntry()

    await vault.set(VAULT_KEY, entry)

    const database = databases.get('injective-autosign')!
    const record = records().get(STORAGE_KEY) as any

    expect(database.version).toBe(1)
    expect([...database.stores.keys()]).toEqual(['keys'])
    expect(database.stores.get('keys')!.keyPath).toBe('storageKey')
    expect([...records().keys()]).toEqual([STORAGE_KEY])
    expect(record).toEqual({
      version: 1,
      storageKey: STORAGE_KEY,
      injectiveAddress: PRIMARY,
      address: entry.sessionAddress,
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
      iv: expect.any(Uint8Array),
      ciphertext: expect.any(ArrayBuffer),
      wrappingKey: expect.any(CryptoKey),
    })
    expect(record.iv).toHaveLength(12)
    expect(record.wrappingKey).toMatchObject({
      extractable: false,
      usages: ['encrypt', 'decrypt'],
      algorithm: { name: 'AES-GCM', length: 256 },
    })
    await expect(
      crypto.subtle.exportKey('raw', record.wrappingKey),
    ).rejects.toThrow()
    expect(
      new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: record.iv },
          record.wrappingKey,
          record.ciphertext,
        ),
      ),
    ).toEqual(entry.privateKey)
  })

  it('encrypts with another key and iv each time', async () => {
    const { vault, records } = createIndexedDbVault()

    await vault.set(VAULT_KEY, createEntry())
    const first = records().get(STORAGE_KEY) as any

    await vault.set(VAULT_KEY, createEntry())
    const second = records().get(STORAGE_KEY) as any

    expect(second.iv).not.toEqual(first.iv)
    await expect(
      crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: second.iv },
        first.wrappingKey,
        second.ciphertext,
      ),
    ).rejects.toThrow()
  })

  it('reads what True Current stored, with the address of the wallet', async () => {
    const { vault, records } = createIndexedDbVault()
    const entry = createEntry()

    await vault.set(VAULT_KEY, entry)
    records().get(STORAGE_KEY)!.address = injectiveToEth(PRIMARY)

    expect(await vault.get(VAULT_KEY)).toMatchObject(entry)
  })

  const storeLikeTrueCurrent = async (
    records: ReturnType<ReturnType<typeof createIndexedDbVault>['records']>,
    { payload, signature }: typeof VECTOR_B,
  ) => {
    const encode = (text: string) => new TextEncoder().encode(text)
    const material = await crypto.subtle.importKey(
      'raw',
      Uint8Array.from(Buffer.from(signature.slice(2), 'hex')),
      'HKDF',
      false,
      ['deriveBits'],
    )
    const privateKey = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: await crypto.subtle.digest('SHA-256', encode(payload)),
        info: encode(`${payload}:deterministic autosign key v1:0`),
      },
      material,
      256,
    )
    const wrappingKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    const iv = crypto.getRandomValues(new Uint8Array(12))

    records.set(STORAGE_KEY, {
      iv,
      wrappingKey,
      version: 1,
      createdAt: 1,
      updatedAt: 1,
      storageKey: STORAGE_KEY,
      injectiveAddress: PRIMARY,
      address: injectiveToEth(PRIMARY),
      ciphertext: await crypto.subtle.encrypt(
        { iv, name: 'AES-GCM' },
        wrappingKey,
        privateKey,
      ),
    })
  }

  it('goes on with the session of True Current, and derives the same key', async () => {
    const { vault, records } = createIndexedDbVault()

    await vault.get(VAULT_KEY)
    await storeLikeTrueCurrent(records(), VECTOR_B)

    const signTypedData = vi.fn(evmSigner.signTypedData)
    const connect = (keys: KeyVault) =>
      createBaseClient({
        network: mainnet,
        signer: { ...evmSigner, signTypedData },
      }).extend(
        autosign({
          vault: keys,
          grants: SEND_GRANTS,
          network: 'internal',
          product: 'truecurrent',
          domainName: 'TrueCurrent',
        }),
      )
    const stored = await connect(vault).autosign.getSessionSigner()

    expect(signTypedData).not.toHaveBeenCalled()
    expect(stored.address).toBe('inj1kct2ux9snl5l2y7lr648d8uhk3ncu4zr9fltmm')

    const derived = connect(memoryVault())

    await derived.autosign.deriveKey()
    expect(await derived.autosign.getSessionAddress()).toBe(stored.address)
  })

  it.each([
    [
      'a changed ciphertext',
      (record: any) => {
        new Uint8Array(record.ciphertext)[0]! ^= 1
      },
    ],
    [
      'an address of another account',
      (record: any) => {
        record.address = OTHER_PRIMARY
      },
    ],
    [
      'an invalid address',
      (record: any) => {
        record.address = 'invalid'
      },
    ],
  ])('rejects %s without quoting the key', async (_name, tamper) => {
    const { vault, records } = createIndexedDbVault()

    await vault.set(VAULT_KEY, createEntry())
    tamper(records().get(STORAGE_KEY))

    const error = await catchError(() => vault.get(VAULT_KEY))

    expect(error).toBeInstanceOf(AutosignVaultError)
    expect(error).toMatchObject({ isCorrupt: true })
    expect(error).not.toHaveProperty('cause')
    expect(String(error)).not.toContain('07'.repeat(4))
  })

  it('reports that there is no IndexedDB, only once it is used', async () => {
    const vault = indexedDbVault()

    expect(await catchError(() => vault.get(VAULT_KEY))).toMatchObject({
      name: 'AutosignVaultError',
      isCorrupt: false,
    })
    await expect(vault.set(VAULT_KEY, createEntry())).rejects.toThrow(
      AutosignVaultError,
    )
  })
})

const plan = (
  required: readonly AutosignGrantSpec[],
  existing: readonly AuthzGrant[],
) =>
  diffGrants({
    required,
    existing,
    now: NOW,
    granter: PRIMARY,
    sessionAddress: SESSION,
  })

const liveGrant = (
  authorization: DecodedAuthorization,
  expiration: Date | undefined = daysFromNow(90),
  grantee: string = SESSION,
): AuthzGrant => ({ granter: PRIMARY, grantee, authorization, expiration })

describe('diffGrants', () => {
  it('tells apart the grantees', () => {
    const required = [
      ...SEND_GRANTS,
      {
        grantee: injectiveToEth(RFQ_CONTRACT),
        authorization: generic(MSG_SEND),
      },
    ]
    const existing = [liveGrant(generic(MSG_SEND))]

    expect(plan(required, existing)).toEqual({
      active: existing,
      needsSetup: true,
      needsRenewal: false,
      missing: [
        {
          granter: PRIMARY,
          reason: 'missing',
          msgTypeUrl: MSG_SEND,
          grantee: RFQ_CONTRACT,
          expiration: daysFromNow(90),
          authorization: generic(MSG_SEND),
        },
      ],
    })
  })

  it.each([
    [91, undefined],
    [30, 'expiring'],
    [1, 'expiring'],
    [0, 'missing'],
    [-1, 'missing'],
  ])('with %i days left, the grant is %s', (days, reason) => {
    const { missing, expiresAt, needsSetup, needsRenewal } = plan(SEND_GRANTS, [
      liveGrant(generic(MSG_SEND), daysFromNow(days)),
    ])

    expect(missing.map((spec) => spec.reason)).toEqual(reason ? [reason] : [])
    expect(needsSetup).toBe(reason === 'missing')
    expect(needsRenewal).toBe(reason === 'expiring')
    expect(expiresAt).toEqual(
      reason === 'missing' ? undefined : daysFromNow(days),
    )
  })

  it('ends with the first grant, and never without an expiration', () => {
    const required = [...SEND_GRANTS, { authorization: generic(MSG_DELEGATE) }]
    const forever = { ...liveGrant(generic(MSG_SEND)), expiration: undefined }

    expect(
      plan(required, [
        liveGrant(generic(MSG_SEND), daysFromNow(80)),
        liveGrant(generic(MSG_DELEGATE), daysFromNow(60)),
      ]).expiresAt,
    ).toEqual(daysFromNow(60))
    expect(plan(SEND_GRANTS, [forever])).toEqual({
      missing: [],
      active: [forever],
      needsSetup: false,
      needsRenewal: false,
    })
  })

  const keys = (...names: string[]): DecodedContractGrantFilter => ({
    keys: names,
    type: 'acceptedKeys',
  })
  const funds = (...amounts: [string, bigint][]): ContractGrantLimit => ({
    type: 'maxFunds',
    amounts: amounts.map(([denom, amount]) => ({ denom, amount })),
  })

  const onContracts = (
    ...grants: [string, bigint][]
  ): DecodedContractExecutionCompatAuthorization => ({
    type: 'contractExecutionCompat',
    grants: grants.map(([contract, remaining]) => ({
      contract,
      limit: calls(remaining),
      filter: { type: 'allowAll' },
    })),
  })
  const both = (first: bigint, second: bigint) =>
    onContracts([CONTRACT, first], [RFQ_CONTRACT, second])
  const twice = (first: bigint, second: bigint) =>
    onContracts([CONTRACT, first], [CONTRACT, second])

  it.each<[string, AuthorizationInput, DecodedAuthorization, boolean]>([
    ['the same', compat(calls(5n)), compat(calls(5n)), true],
    ['some calls used', compat(calls(5n)), compat(calls(2n)), true],
    ['more calls', compat(calls(5n)), compat(calls(6n)), false],
    ['another limit', compat(calls(5n)), compat(funds(['inj', 5n])), false],
    [
      'some funds used',
      compat(funds(['inj', 5n], ['usdt', 3n])),
      compat(funds(['usdt', 3n], ['inj', 1n])),
      true,
    ],
    [
      'a denom used up',
      compat(funds(['inj', 5n], ['usdt', 3n])),
      compat(funds(['inj', 5n])),
      false,
    ],
    [
      'another denom too',
      compat(funds(['inj', 5n])),
      compat(funds(['inj', 5n], ['usdt', 3n])),
      false,
    ],
    [
      'the keys in another order',
      compat(calls(5n), keys('a', 'b')),
      compat(calls(5n), keys('b', 'a')),
      true,
    ],
    [
      'fewer keys',
      compat(calls(5n), keys('a', 'b')),
      compat(calls(5n), keys('a')),
      false,
    ],
    [
      'the same messages',
      {
        type: 'contractExecutionCompat',
        grants: [
          {
            contract: CONTRACT,
            limit: calls(5n),
            filter: { type: 'acceptedMessages', messages: [{ a: 1 }] },
          },
        ],
      },
      compat(calls(5n), { type: 'acceptedMessages', messages: ['{"a":1}'] }),
      true,
    ],
    [
      'another contract',
      compat(calls(5n)),
      compat(calls(5n), { type: 'allowAll' }, RFQ_CONTRACT),
      false,
    ],
    ['any contract', compat(calls(5n)), generic(EXECUTE_COMPAT), false],
    ['a contract more', compat(calls(5n)), both(5n, 5n), false],
    ['a contract less', both(5n, 5n), compat(calls(5n)), false],
    ['a contract twice', both(5n, 5n), twice(5n, 5n), false],
    ['one grant for two', twice(5n, 1n), twice(5n, 5n), false],
    ['two grants, the smaller first', twice(5n, 1n), twice(1n, 4n), true],
    ['two grants, the smaller last', twice(5n, 1n), twice(4n, 1n), true],
    [
      'a key twice',
      compat(calls(5n), keys('a', 'b')),
      compat(calls(5n), keys('a', 'a')),
      false,
    ],
    [
      'the other message type',
      compat(calls(5n)),
      { ...compat(calls(5n)), type: 'contractExecution' },
      false,
    ],
  ])('compares contract grants: %s', (_name, required, live, isActive) => {
    const { active, needsSetup } = plan(
      [{ authorization: required }],
      [liveGrant(live)],
    )

    expect(needsSetup).toBe(!isActive)
    expect(active).toHaveLength(isActive ? 1 : 0)
  })

  it.each<[string, unknown]>([
    ['no request', undefined],
    ['an invalid granter', { granter: 'inj1' }],
    ['an invalid session', { sessionAddress: 'inj1' }],
    ['no required grants', { required: [] }],
    ['no existing grants', { existing: undefined }],
    ['a grant without authorization', { existing: [{}] }],
    ['an invalid time', { now: NaN }],
    ['no duration', { grantDurationSeconds: 0n }],
    ['a negative threshold', { renewThresholdSeconds: -1n }],
    ['a duration beyond any date', { grantDurationSeconds: 10n ** 15n }],
    ['a duration beyond the year 9999', { grantDurationSeconds: 10n ** 12n }],
  ])('rejects %s', (_name, change) => {
    const request = {
      existing: [],
      granter: PRIMARY,
      required: SEND_GRANTS,
      sessionAddress: SESSION,
    }

    expect(() =>
      diffGrants((change && { ...request, ...change }) as never),
    ).toThrow(ValidationError)
  })

  it('takes both forms of an address', () => {
    const existing = [liveGrant(generic(MSG_SEND))]

    expect(
      diffGrants({
        existing,
        now: NOW,
        required: SEND_GRANTS,
        granter: injectiveToEth(PRIMARY),
        sessionAddress: injectiveToEth(SESSION),
      }).active,
    ).toEqual(existing)
  })

  it('rejects authorizations that would replace each other', () => {
    expect(() =>
      plan(
        [
          { authorization: compat(calls(1n)) },
          { grantee: SESSION, authorization: compat(calls(2n)) },
        ],
        [],
      ),
    ).toThrow(ValidationError)
  })
})

it('plans one revocation per grantee and message type', async () => {
  const msgs = await prepareRevokes(createTestChain().reader, {
    granter: PRIMARY,
    sessionAddress: SESSION,
    grants: [
      ...SEND_GRANTS,
      { grantee: SESSION, authorization: generic(MSG_SEND) },
      { grantee: RFQ_CONTRACT, authorization: generic(MSG_SEND) },
      { authorization: compat(calls(1n)) },
    ],
  })

  expect(msgs.map(({ toProtoJson }) => toProtoJson?.())).toEqual(
    [
      [SESSION, MSG_SEND],
      [RFQ_CONTRACT, MSG_SEND],
      [SESSION, EXECUTE_COMPAT],
    ].map(([grantee, msgTypeUrl]) => ({
      '@type': MSG_REVOKE,
      granter: PRIMARY,
      grantee,
      msg_type_url: msgTypeUrl,
    })),
  )
})

it.each<[string, unknown]>([
  ['no request', undefined],
  ['an invalid granter', { granter: 'inj1' }],
  ['an invalid session', { sessionAddress: '' }],
  ['an invalid grantee', { grants: [{ ...SEND_GRANTS[0], grantee: 'x' }] }],
  ['no grants', { grants: undefined }],
])('rejects revocations with %s', async (_name, change) => {
  const request = {
    granter: PRIMARY,
    grants: SEND_GRANTS,
    sessionAddress: SESSION,
  }

  await expect(
    prepareRevokes(
      createTestChain().reader,
      (change && { ...request, ...change }) as never,
    ),
  ).rejects.toThrow(ValidationError)
})

describe('checkMsgsEligibility', () => {
  const send = SEND_MSG
  const check = (msgs: readonly EncodedMsg[], ...grants: AuthzGrant[]) =>
    checkMsgsEligibility(msgs, grants, SESSION, NOW).eligible

  it('takes one message, also of sdk-ts', () => {
    const grants = [liveGrant(generic(MSG_SEND))]

    for (const msg of [send, toSdkMsg(send)]) {
      expect(checkMsgsEligibility(msg, grants, SESSION, NOW)).toEqual({
        eligible: true,
      })
    }
  })

  it('takes an active grant of the session for every message', async () => {
    const grant = liveGrant(generic(MSG_SEND))
    const swap = encodeExecute({ swap: {} })

    expect(check([send, send], grant)).toBe(true)
    expect(check([send])).toBe(false)
    expect(check([send], liveGrant(generic(MSG_SEND), daysFromNow(0)))).toBe(
      false,
    )
    expect(
      check([send], liveGrant(generic(MSG_SEND), undefined, RFQ_CONTRACT)),
    ).toBe(false)
    expect(checkMsgsEligibility([send, swap], [grant], SESSION, NOW)).toEqual({
      eligible: false,
      ineligibleTypeUrls: [EXECUTE_COMPAT],
      reason: expect.stringContaining(EXECUTE_COMPAT),
    })
  })

  it.each([
    ['compat', true, 'contractExecutionCompat', EXECUTE_COMPAT],
    ['plain', false, 'contractExecution', EXECUTE],
  ] as const)(
    'checks %s executions',
    async (_name, isCompat, type, msgTypeUrl) => {
      const grant = (
        limit: ContractGrantLimit,
        filter: DecodedContractGrantFilter,
      ) => liveGrant({ type, grants: [{ limit, filter, contract: CONTRACT }] })
      const swapOnly: DecodedContractGrantFilter = {
        type: 'acceptedKeys',
        keys: ['swap'],
      }
      const all: DecodedContractGrantFilter = { type: 'allowAll' }
      const exact: DecodedContractGrantFilter = {
        type: 'acceptedMessages',
        messages: ['{"swap":{}}'],
      }
      const amounts = [{ denom: 'inj', amount: 5n }]
      const maxFunds = { type: 'maxFunds', amounts } as const
      const combined = {
        type: 'combined',
        callsRemaining: 2n,
        amounts,
      } as const
      const swap = encodeExecute({ swap: {} }, { isCompat })
      const paid = encodeExecute({ swap: {} }, { isCompat, inj: 3n })
      const other = encodeExecute({ claim: {} }, { isCompat })
      const both = encodeExecute({ swap: {}, claim: {} }, { isCompat })
      const elsewhere = encodeExecute(
        { swap: {} },
        { isCompat, contract: RFQ_CONTRACT },
      )

      expect(swap.typeUrl).toBe(msgTypeUrl)
      expect(check([swap], liveGrant(generic(msgTypeUrl)))).toBe(true)
      expect(check([elsewhere], grant(calls(9n), all))).toBe(false)

      expect(check([swap], grant(calls(9n), swapOnly))).toBe(true)
      expect(check([other], grant(calls(9n), swapOnly))).toBe(false)
      expect(check([both], grant(calls(9n), swapOnly))).toBe(false)
      expect(check([both], grant(calls(9n), all))).toBe(true)
      expect(check([swap], grant(calls(9n), exact))).toBe(true)
      expect(check([other], grant(calls(9n), exact))).toBe(false)

      expect(check([swap, swap], grant(calls(2n), all))).toBe(true)
      expect(check([swap, swap, swap], grant(calls(2n), all))).toBe(false)
      expect(check([swap], grant(calls(0n), all))).toBe(false)
      expect(check([paid], grant(calls(9n), all))).toBe(false)

      expect(check([paid, swap, swap], grant(maxFunds, all))).toBe(true)
      expect(check([paid, paid], grant(maxFunds, all))).toBe(false)

      expect(check([paid, swap], grant(combined, all))).toBe(true)
      expect(check([swap, swap, swap], grant(combined, all))).toBe(false)
      expect(check([paid, paid], grant(combined, all))).toBe(false)
    },
  )
})

/** Another scope that sends. */
const sends = () =>
  defineExtension({
    name: 'sends',
    read: () => ({}),
    write: (context) => ({
      send: (msg: EncodedMsg) => send(context, msg, FIXED_TX),
    }),
  })

const createClient = (
  chain: ReturnType<typeof createAuthzChain>,
  options: Partial<AutosignOptions> = {},
  signer: Signer = evmSigner,
) =>
  createBaseClient({
    signer,
    network: testnet,
    transports: chain.transports,
  })
    .extend(tx())
    .extend(authz())
    .extend(autosign({ now: () => NOW, grants: SEND_GRANTS, ...options }))

type Client = ReturnType<typeof createClient>

const GRANT_TX = { gas: FIXED_TX.gas, timeoutHeight: FIXED_TX.timeoutHeight }

describe('lifecycle', () => {
  it('sets up, reports, revokes and grants, one at a time', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      grants: [
        ...SEND_GRANTS,
        { grantee: RFQ_CONTRACT, authorization: compat(calls(5n)) },
      ],
    })

    expect(await client.autosign.status()).toEqual({
      enabled: false,
      needsSetup: true,
      activeGrants: [],
      missingGrants: [],
      hasLocalKey: false,
      needsRenewal: false,
    })
    expect(await client.autosign.getSessionAddress()).toBeUndefined()

    const { tx, sessionAddress } = await client.autosign.setup(GRANT_TX)

    expect(tx?.code).toBe(0)
    expect(chain.sent).toHaveLength(1)
    expect(chain.sent[0]?.signedBy).toBe(PRIMARY)
    expect(chain.sent[0]?.msgs.map(({ typeUrl }) => typeUrl)).toEqual([
      MSG_GRANT,
      MSG_GRANT,
    ])
    expect(await client.autosign.getSessionAddress()).toBe(sessionAddress)
    expect(await client.autosign.status()).toEqual({
      sessionAddress,
      enabled: true,
      missingGrants: [],
      hasLocalKey: true,
      needsSetup: false,
      needsRenewal: false,
      activeGrants: chain.live(),
      expiresAt: daysFromNow(90),
    })
    expect(await client.autosign.grant(GRANT_TX)).toBeUndefined()
    expect(await client.autosign.setup(GRANT_TX)).toEqual({ sessionAddress })
    expect(chain.sent).toHaveLength(1)

    await client.autosign.revoke({}, GRANT_TX)

    expect(chain.sent).toHaveLength(2)
    expect(chain.sent[1]?.signedBy).toBe(PRIMARY)
    expect(chain.live()).toEqual([])
    expect(await client.autosign.status()).toMatchObject({
      enabled: false,
      hasLocalKey: true,
      needsSetup: true,
    })
    expect(await client.autosign.revoke({}, GRANT_TX)).toBeUndefined()

    await client.autosign.grant(GRANT_TX)

    expect(chain.live()).toHaveLength(2)
  })

  it('renews only what ends soon', async () => {
    let now = NOW
    const chain = createAuthzChain()
    const client = createClient(chain, { now: () => now })

    await client.autosign.setup(GRANT_TX)
    expect(await client.autosign.renew(GRANT_TX)).toBeUndefined()

    now += 60 * DAY_MS
    expect(await client.autosign.status()).toMatchObject({
      enabled: true,
      needsRenewal: true,
    })
    await client.autosign.renew(GRANT_TX)
    expect(chain.live()[0]?.expiration).toEqual(daysFromNow(150))

    await client.autosign.revoke({}, GRANT_TX)
    expect(await client.autosign.renew(GRANT_TX)).toBeUndefined()
  })

  it('reads every page of the grants', async () => {
    const chain = createAuthzChain({ pageSize: 2 })
    const client = createClient(chain)
    const { sessionAddress } = await client.autosign.deriveKey()

    for (const index of [1, 2, 3, 4]) {
      await chain.seed({
        granter: PRIMARY,
        authorization: generic(MSG_SEND),
        grantee: ethToInjective(`0x${`0${index}`.repeat(20)}`),
      })
    }

    await chain.seed({
      granter: PRIMARY,
      grantee: sessionAddress,
      authorization: generic(MSG_SEND),
    })

    expect(await client.autosign.status()).toMatchObject({ enabled: true })
  })

  it('never takes a failed request for having no grants', async () => {
    const chain = createAuthzChain({
      handlers: {
        GranterGrants: () => {
          throw new RpcError('denied', 'PERMISSION_DENIED')
        },
      },
    })
    const client = createClient(chain)

    await client.autosign.deriveKey()

    for (const run of [
      () => client.autosign.status(),
      () => client.autosign.planGrants(),
      () => client.autosign.grant(),
      () => client.autosign.revoke(),
      () => client.tx.send(SEND_MSG, FIXED_TX),
    ]) {
      await expect(run()).rejects.toThrow(GrpcTransportError)
    }

    expect(chain.sent).toEqual([])
  })

  it('needs a key to grant and to revoke', async () => {
    const client = createClient(createAuthzChain())

    for (const run of [
      () => client.autosign.grant(),
      () => client.autosign.renew(),
      () => client.autosign.revoke(),
    ]) {
      const error = await catchError(run)

      expect(error).toBeInstanceOf(AutosignNotReadyError)
      expect(GrantError.isError(error)).toBe(true)
    }
  })

  it('plans without asking the wallet or storing anything', async () => {
    const chain = createAuthzChain()
    const vault = memoryVault()
    const set = vi.spyOn(vault, 'set')
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createClient(
      chain,
      { vault },
      { ...evmSigner, signTypedData },
    )

    await expect(client.autosign.planGrants()).rejects.toThrow(
      AutosignNotReadyError,
    )

    const planned = await client.autosign.planGrants({
      sessionAddress: injectiveToEth(SESSION),
    })

    expect(planned.needsSetup).toBe(true)
    expect(planned.sessionAddress).toBe(SESSION)
    expect(planned.msgs.map(({ typeUrl }) => typeUrl)).toEqual([MSG_GRANT])
    expect(set).not.toHaveBeenCalled()
    expect(signTypedData).not.toHaveBeenCalled()

    const { sessionAddress } = await client.autosign.deriveKey()

    expect(await client.autosign.planGrants()).toMatchObject({ sessionAddress })
    expect(chain.sent).toEqual([])
  })

  it.each([{ granter: 'x' }, { sessionAddress: 'x' }])(
    'rejects %o before any request',
    async (change) => {
      const chain = createAuthzChain()
      const getAddress = vi.fn(evmSigner.getAddress)
      const client = createClient(chain, {}, { ...evmSigner, getAddress })
      const readOnly = createBaseClient({
        network: testnet,
        transports: chain.transports,
      }).extend(autosign({ grants: SEND_GRANTS }))

      await expect(client.autosign.planGrants(change)).rejects.toThrow(
        ValidationError,
      )
      await expect(
        readOnly.autosign.planGrants({ granter: PRIMARY, ...change }),
      ).rejects.toThrow(ValidationError)
      expect(getAddress).not.toHaveBeenCalled()
      expect(chain.methods()).toEqual([])
    },
  )

  it('makes a new ephemeral key each time, without the wallet', async () => {
    const client = createClient(
      createAuthzChain(),
      { derivation: { version: 'ephemeral' } },
      DIGEST_SIGNER,
    )
    const first = await client.autosign.deriveKey()

    expect(await client.autosign.setup(GRANT_TX)).toMatchObject(first)
    expect(await client.autosign.deriveKey()).not.toEqual(first)
  })

  it('replaces a broken key, but asks only once when storing fails', async () => {
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const vault: KeyVault = {
      ...memoryVault(),
      get: async () => ({
        ...createEntry(),
        createdAt: 1,
        updatedAt: 1,
        sessionAddress: OTHER_PRIMARY,
      }),
      set: async () => {
        throw new Error(`secret ${bytesToHex(createEntry().privateKey)}`)
      },
    }
    const client = createClient(
      createAuthzChain(),
      { vault },
      { ...evmSigner, signTypedData },
    )

    await expect(client.autosign.status()).rejects.toThrow(AutosignVaultError)

    const error = await catchError(() => client.autosign.setup(GRANT_TX))

    expect(error).toBeInstanceOf(AutosignVaultError)
    expect(String(error)).not.toContain('0707')
    expect(signTypedData).toHaveBeenCalledTimes(1)
  })
})

describe('revoke', () => {
  it('works with the address of a key that this device lost', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, { derivation: { version: 'ephemeral' } })
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.autosign.clearLocalKey()
    await client.autosign.revoke(
      { sessionAddress: injectiveToEth(sessionAddress) },
      GRANT_TX,
    )

    expect(chain.live()).toEqual([])
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
  })

  it('takes back everything of the session, but not of others', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      grants: [
        ...SEND_GRANTS,
        { grantee: RFQ_CONTRACT, authorization: compat(calls(5n)) },
      ],
    })
    const seed = (grantee: string, authorization: AuthorizationInput) =>
      chain.seed({ grantee, authorization, granter: PRIMARY })

    await client.autosign.setup(GRANT_TX)

    const session = (await client.autosign.getSessionAddress())!

    await seed(session, generic(MSG_DELEGATE))
    await seed(session, compat(calls(1n)))
    await seed(RFQ_CONTRACT, generic(MSG_SEND))
    await seed(RECIPIENT, generic(MSG_SEND))
    await client.autosign.revoke({}, GRANT_TX)

    expect(chain.sent.at(-1)?.msgs).toHaveLength(4)
    expect(
      chain
        .live()
        .map(({ grantee, authorization }) => [grantee, authorization]),
    ).toEqual([
      [RFQ_CONTRACT, generic(MSG_SEND)],
      [RECIPIENT, generic(MSG_SEND)],
    ])
  })

  it('leaves the authorizations that it does not know', async () => {
    const grantOf = (typeUrl: string, value: Uint8Array) => ({
      granter: PRIMARY,
      grantee: SESSION,
      authorization: { typeUrl, value },
    })
    const chain = createAuthzChain({
      handlers: {
        GranterGrants: () => ({
          grants: [
            grantOf(
              '/cosmos.staking.v1beta1.StakeAuthorization',
              new Uint8Array(),
            ),
            grantOf(
              '/cosmos.authz.v1beta1.GenericAuthorization',
              GenericAuthorizationPb.toBinary({ msg: MSG_SEND }),
            ),
          ],
        }),
      },
    })

    await createClient(chain).autosign.revoke(
      { sessionAddress: SESSION },
      GRANT_TX,
    )

    expect(
      chain.sent[0]?.msgs.map(
        ({ value }) => MsgRevoke.fromBinary(value).msgTypeUrl,
      ),
    ).toEqual([MSG_SEND])
  })

  it('rejects an invalid address before any request', async () => {
    const chain = createAuthzChain()

    await expect(
      createClient(chain).autosign.revoke({ sessionAddress: 'inj1' }),
    ).rejects.toThrow(ValidationError)
    expect(chain.methods()).toEqual([])
  })
})

describe('setup at the same time', () => {
  it.each([{ version: 'v1' }, { version: 'ephemeral' }] as const)(
    'asks and grants once with a $version key',
    async (derivation) => {
      const chain = createAuthzChain()
      const vault = memoryVault()
      const set = vi.spyOn(vault, 'set')
      const signTypedData = vi.fn(evmSigner.signTypedData)
      const client = createClient(
        chain,
        { vault, derivation },
        { ...evmSigner, signTypedData },
      )
      const setups = await Promise.all([
        client.autosign.setup(GRANT_TX),
        client.autosign.setup(GRANT_TX),
        client.extend(sends()).autosign.setup(GRANT_TX),
      ])
      const { sessionAddress } = setups[0]

      expect(setups[1]).toEqual(setups[0])
      expect(setups[2]).toEqual(setups[0])
      expect(set).toHaveBeenCalledTimes(1)
      expect(chain.sent).toHaveLength(1)
      expect(chain.live()).toMatchObject([{ grantee: sessionAddress }])
      expect(signTypedData).toHaveBeenCalledTimes(
        derivation.version === 'v1' ? 2 : 1,
      )
      expect(await client.autosign.setup(GRANT_TX)).toEqual({ sessionAddress })
    },
  )

  it('gives each caller what it asked for', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const broadcast = { ...GRANT_TX, confirm: 'broadcast' } as const
    const [handle, receipt] = await Promise.all([
      client.autosign.setup(broadcast),
      client.autosign.setup(GRANT_TX),
    ])

    expect(receipt.tx?.code).toBe(0)
    expect(await handle.tx?.waitForInclusion()).toEqual(receipt.tx)

    await client.autosign.revoke({}, GRANT_TX)

    const [included, sent] = await Promise.all([
      client.autosign.setup(GRANT_TX),
      client.autosign.setup(broadcast),
    ])

    expect(sent.tx?.txHash).toBe(included.tx?.txHash)
    expect(await sent.tx?.waitForInclusion()).toEqual(included.tx)
    expect(chain.sent).toHaveLength(3)
  })

  it('keeps apart the accounts', async () => {
    const chain = createAuthzChain()
    const first = createClient(chain)
    const second = first.withSigner(otherEvmSigner)
    const setups = await Promise.all([
      first.autosign.setup(GRANT_TX),
      second.autosign.setup(GRANT_TX),
    ])

    expect(setups[0].sessionAddress).not.toBe(setups[1].sessionAddress)
    expect(chain.sent.map(({ signedBy }) => signedBy).sort()).toEqual(
      [PRIMARY, OTHER_PRIMARY].sort(),
    )
  })

  it('fails for all, and starts again afterwards', async () => {
    const chain = createAuthzChain()
    const signTypedData = vi
      .fn(evmSigner.signTypedData)
      .mockRejectedValueOnce(Object.assign(new Error('no'), { code: 4001 }))
    const client = createClient(chain, {}, { ...evmSigner, signTypedData })
    const results = await Promise.allSettled([
      client.autosign.setup(GRANT_TX),
      client.autosign.setup(GRANT_TX),
    ])

    expect(results).toMatchObject([
      { reason: { name: 'UserRejectedError' } },
      { reason: { name: 'UserRejectedError' } },
    ])
    expect(signTypedData).toHaveBeenCalledTimes(1)
    expect((await client.autosign.setup(GRANT_TX)).tx?.code).toBe(0)
  })

  it.each([0, 1])('goes on when only call %i is aborted', async (aborted) => {
    const chain = createAuthzChain()
    const controller = new AbortController()
    const signTypedData = vi.fn(async (typedData: InjectiveTypedData) => {
      controller.abort()

      return evmSigner.signTypedData(typedData)
    })
    const client = createClient(chain, {}, { ...evmSigner, signTypedData })
    const results = await Promise.allSettled(
      [0, 1].map((index) =>
        client.autosign.setup({
          ...GRANT_TX,
          ...(index === aborted && { signal: controller.signal }),
        }),
      ),
    )

    expect(results[aborted]).toMatchObject({
      status: 'rejected',
      reason: { code: 'CANCELLED' },
    })
    expect(results[1 - aborted]).toMatchObject({
      status: 'fulfilled',
      value: { tx: { code: 0 } },
    })
    expect(chain.sent).toHaveLength(1)
  })
})

it('never sends again what a setup that was aborted may have sent', async () => {
  const controller = new AbortController()
  const chain = createAuthzChain()
  const { autosign: session } = createClient(chain)

  chain.pauseBlocks()

  const aborted = catchError(() =>
    session.setup({ ...GRANT_TX, signal: controller.signal }),
  )

  await vi.waitFor(() => expect(chain.sent).toHaveLength(1))

  const joined = catchError(() => session.setup({ ...GRANT_TX, timeout: 1 }))

  await new Promise((resolve) => setTimeout(resolve))
  controller.abort()

  for (const error of [await aborted, await joined]) {
    expect(error).toBeInstanceOf(AmbiguousBroadcastError)
  }

  expect(chain.sent).toHaveLength(1)
})

describe('msgs', () => {
  const extra = SEND_MSG
  const typeUrlsOf = (chain: ReturnType<typeof createAuthzChain>) =>
    chain.sent.map(({ msgs }) => msgs.map(({ typeUrl }) => typeUrl))

  it('are approved with the grants, once there is a key', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const msgs = vi.fn(async () => [extra])
    const { tx: receipt, sessionAddress } = await client.autosign.setup({
      ...GRANT_TX,
      msgs,
    })

    expect(receipt?.code).toBe(0)
    expect(msgs).toHaveBeenCalledExactlyOnceWith({
      sessionAddress,
      granter: PRIMARY,
    })
    expect(typeUrlsOf(chain)).toEqual([[MSG_GRANT, MSG_SEND]])
    expect(chain.sent[0]?.signedBy).toBe(PRIMARY)
  })

  it('can be messages of sdk-ts in every call that takes them', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const msgs = toSdkMsg(extra)

    await client.autosign.setup({ ...GRANT_TX, msgs })
    await client.autosign.setup({ ...GRANT_TX, msgs: async () => [msgs] })
    await client.autosign.grant({ ...GRANT_TX, msgs: [msgs, extra] })
    await client.autosign.renew({ ...GRANT_TX, msgs })
    await client.autosign.revoke({}, { ...GRANT_TX, msgs: () => msgs })

    expect(typeUrlsOf(chain)).toEqual([
      [MSG_GRANT, MSG_SEND],
      [MSG_SEND],
      [MSG_SEND, MSG_SEND],
      [MSG_SEND],
      [MSG_REVOKE, MSG_SEND],
    ])
    expect(chain.sent.every(({ signedBy }) => signedBy === PRIMARY)).toBe(true)
  })

  it('are sent too when no grant is missing', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)

    await client.autosign.setup(GRANT_TX)
    await client.autosign.setup({ ...GRANT_TX, msgs: [extra] })
    await client.autosign.grant({ ...GRANT_TX, msgs: [extra] })

    expect(typeUrlsOf(chain)).toEqual([[MSG_GRANT], [MSG_SEND], [MSG_SEND]])
    expect(chain.sent.every(({ signedBy }) => signedBy === PRIMARY)).toBe(true)

    const nothing = await client.autosign.setup({
      ...GRANT_TX,
      msgs: () => [],
    })

    expect(nothing.tx).toBeUndefined()
    expect(await client.autosign.grant({ msgs: [] })).toBeUndefined()
    expect(chain.sent).toHaveLength(3)
  })

  it('wait for a setup that is under way, and are never dropped', async () => {
    const chain = createAuthzChain()
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createClient(chain, {}, { ...evmSigner, signTypedData })
    const setups = await Promise.all([
      client.autosign.setup(GRANT_TX),
      client.autosign.setup({ ...GRANT_TX, msgs: [extra] }),
      client.autosign.setup({ ...GRANT_TX, msgs: [extra, extra] }),
    ])

    expect(
      new Set(setups.map(({ sessionAddress }) => sessionAddress)).size,
    ).toBe(1)
    expect(typeUrlsOf(chain)).toEqual([
      [MSG_GRANT],
      [MSG_SEND],
      [MSG_SEND, MSG_SEND],
    ])
    expect(signTypedData).toHaveBeenCalledTimes(4)
  })

  it('are checked before the wallet has to sign anything', async () => {
    const chain = createAuthzChain()
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createClient(chain, {}, { ...evmSigner, signTypedData })
    const { toProtoJson: _, toAmino: __, ...unsignable } = extra

    for (const msgs of [[unsignable], [{}] as never, 'x' as never]) {
      await expect(
        client.autosign.setup({ ...GRANT_TX, msgs }),
      ).rejects.toThrow(ValidationError)
    }

    expect(signTypedData).not.toHaveBeenCalled()
    expect(chain.sent).toHaveLength(0)
  })

  it('are sent with what `revoke` takes back, and without it', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const msgs = vi.fn(async () => [extra])
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.autosign.revoke(undefined, { ...GRANT_TX, msgs })
    await client.autosign.revoke({}, { ...GRANT_TX, msgs: [extra] })

    expect(msgs).toHaveBeenCalledExactlyOnceWith({
      sessionAddress,
      granter: PRIMARY,
    })
    expect(typeUrlsOf(chain)).toEqual([
      [MSG_GRANT],
      [MSG_REVOKE, MSG_SEND],
      [MSG_SEND],
    ])
    expect(chain.sent.every(({ signedBy }) => signedBy === PRIMARY)).toBe(true)
    expect(
      await client.autosign.revoke({}, { ...GRANT_TX, msgs: [] }),
    ).toBeUndefined()
  })

  it('tell the session that `revoke` is for, also without its key', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const msgs = vi.fn(() => [extra])

    const error = await catchError(() =>
      client.autosign.revoke({}, { ...GRANT_TX, msgs }),
    )

    expect(error).toBeInstanceOf(AutosignNotReadyError)
    expect(String(error)).toMatch(/Pass the `sessionAddress`/)
    expect(msgs).not.toHaveBeenCalled()
    expect(chain.sent).toEqual([])

    await client.autosign.revoke(
      { sessionAddress: injectiveToEth(SESSION) },
      { ...GRANT_TX, msgs },
    )

    expect(msgs).toHaveBeenCalledExactlyOnceWith({
      granter: PRIMARY,
      sessionAddress: SESSION,
    })
    expect(typeUrlsOf(chain)).toEqual([[MSG_SEND]])
  })

  it('are checked before anything is revoked', async () => {
    const chain = createAuthzChain()
    const signTypedData = vi.fn(evmSigner.signTypedData)
    const client = createClient(chain, {}, { ...evmSigner, signTypedData })

    for (const msgs of [[{}] as never, 'x' as never, () => [{}] as never]) {
      await expect(
        client.autosign.revoke(
          { sessionAddress: SESSION },
          { ...GRANT_TX, msgs },
        ),
      ).rejects.toThrow(ValidationError)
    }

    expect(signTypedData).not.toHaveBeenCalled()
  })

  it('fail the setup when they can not be made, with nothing sent', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const setup = client.autosign.setup({
      ...GRANT_TX,
      msgs: () => Promise.reject(new Error('no route')),
    })

    await expect(setup).rejects.toThrow('no route')
    expect(chain.sent).toHaveLength(0)
    expect((await client.autosign.setup(GRANT_TX)).tx?.code).toBe(0)
  })
})

describe('setup with an automatic fee grant', () => {
  const connect = (options?: Partial<AutosignOptions>) => {
    const chain = createAuthzChain()
    const signArbitrary = vi.fn(async () => 'AAAA')
    const client = createClient(chain, options, {
      ...DIRECT_SIGNER,
      signArbitrary,
    })

    return { chain, client, signArbitrary }
  }
  const SPONSORED = { ...GRANT_TX, feeMode: { type: 'feeGrant' } } as const

  it.each<[string, Partial<AutosignOptions>, EncodedMsg[]]>([
    ['the key is new', { derivation: { version: 'ephemeral' } }, []],
    ['there are messages', {}, [SEND_MSG]],
  ])('asks and stores nothing when %s', async (_name, options, msgs) => {
    const { client, signArbitrary } = connect(options)

    expect(
      await catchError(() => client.autosign.setup({ ...SPONSORED, msgs })),
    ).toMatchObject({ reason: 'notCovered' })
    expect(signArbitrary).not.toHaveBeenCalled()
    expect(await client.autosign.getSessionAddress()).toBeUndefined()
  })

  it('works on a new device when the grants are still live', async () => {
    const { chain, client } = connect()
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.autosign.clearLocalKey()

    expect(await client.autosign.setup(SPONSORED)).toEqual({ sessionAddress })
    expect(chain.sent).toHaveLength(1)
  })

  it('fails once it turns out that grants are missing', async () => {
    const { chain, client } = connect()

    expect(
      await catchError(() => client.autosign.setup(SPONSORED)),
    ).toMatchObject({ name: 'FeeGrantError', reason: 'notCovered' })
    expect(chain.sent).toHaveLength(0)
  })
})

describe('getSessionSigner', () => {
  const connect = async () => {
    const client = createClient(createAuthzChain())

    await client.autosign.deriveKey()

    return client
  }

  it('signs as the session, without asking the wallet', async () => {
    const client = await connect()
    const session = await client.autosign.getSessionSigner()
    const { evmAddress: address } = session

    expect(session.address).toBe(await client.autosign.getSessionAddress())
    expect(ethToInjective(address)).toBe(session.address)
    expect(pubKeyToInjectiveAddress(session.pubKey)).toBe(session.address)

    for (const message of ['Sign in: 1', new Uint8Array([1, 2, 255])]) {
      const signature = await session.signMessage(message)
      const raw = typeof message === 'string' ? message : { raw: message }

      expect(await verifyMessage({ address, signature, message: raw })).toBe(
        true,
      )
    }

    const typedData = {
      domain: { name: 'App' },
      primaryType: 'Login',
      message: { nonce: '1' },
      types: {
        Login: [{ name: 'nonce', type: 'string' }],
        EIP712Domain: [{ name: 'name', type: 'string' }],
      },
    } as const
    const signature = await session.signTypedData(typedData)

    expect(await verifyTypedData({ ...typedData, address, signature })).toBe(
      true,
    )
  })

  it('needs a key, and ends with it', async () => {
    const client = await connect()
    const session = await client.autosign.getSessionSigner()

    await client.autosign.clearLocalKey()

    for (const run of [
      () => session.signMessage('a'),
      () => client.autosign.getSessionSigner(),
    ]) {
      expect(await catchError(run)).toBeInstanceOf(AutosignNotReadyError)
    }
  })

  it('never signs with a key that replaced its own', async () => {
    const client = createClient(createAuthzChain(), {
      derivation: { version: 'ephemeral' },
    })

    await client.autosign.deriveKey()

    const session = await client.autosign.getSessionSigner()

    await client.autosign.deriveKey()

    expect(await catchError(() => session.signMessage('a'))).toBeInstanceOf(
      AutosignNotReadyError,
    )
  })

  it('does not give away the private key', async () => {
    const client = await connect()

    expect(
      Object.keys(await client.autosign.getSessionSigner()).sort(),
    ).toEqual([
      'address',
      'evmAddress',
      'pubKey',
      'signMessage',
      'signTypedData',
    ])
  })
})

describe('warmUp', () => {
  const connect = async (handlers: Record<string, RpcHandler> = {}) => {
    const chain = createAuthzChain({ handlers })
    const client = createClient(chain)

    await client.autosign.setup(GRANT_TX)
    chain.calls.length = 0

    return { chain, client }
  }
  const BASE_FEE = {
    GetEipBaseFee: () => ({ baseFee: { baseFee: `1${'0'.repeat(18)}` } }),
    GetLatestBlock: () => ({ sdkBlock: { header: { height: 10n } } }),
  }

  it('shares one run, which one caller can leave', async () => {
    const { chain, client } = await connect(BASE_FEE)
    const controller = new AbortController()
    const warmUps = [
      client.autosign.warmUp({ signal: controller.signal }),
      client.autosign.warmUp(),
      client.withSigner(evmSigner).autosign.warmUp(),
    ]

    controller.abort()

    const [aborted, ...others] = await Promise.allSettled(warmUps)

    expect(aborted).toMatchObject({ reason: { code: 'CANCELLED' } })
    expect(others.map(({ status }) => status)).toEqual([
      'fulfilled',
      'fulfilled',
    ])
    expect(chain.methods().sort()).toEqual([
      'Account',
      'GetEipBaseFee',
      'GetLatestBlock',
      'GranterGrants',
    ])
    expect(chain.sent).toHaveLength(1)
  })

  it('does not join a run of a key that is gone', async () => {
    const blocks: ((height: bigint) => void)[] = []
    const chain = createAuthzChain({
      handlers: {
        ...BASE_FEE,
        GetLatestBlock: async () => ({
          sdkBlock: {
            header: {
              height: await new Promise<bigint>((resolve) => {
                blocks.push(resolve)
              }),
            },
          },
        }),
      },
    })
    const { autosign: session } = createClient(chain, {
      derivation: { version: 'ephemeral' },
    })

    await session.deriveKey()

    const first = session.warmUp()

    await vi.waitFor(() => expect(blocks).toHaveLength(1))
    await session.clearLocalKey()
    expect(await catchError(() => session.warmUp())).toBeInstanceOf(
      AutosignNotReadyError,
    )

    await session.deriveKey()

    const second = session.warmUp()

    await vi.waitFor(() => expect(blocks).toHaveLength(2))
    await session.deriveKey()

    const third = session.warmUp()

    await vi.waitFor(() => expect(blocks).toHaveLength(3))
    blocks.slice(0, 2).forEach((resolve) => resolve(10n))
    await Promise.all([first, second])

    const joined = session.warmUp()

    blocks[2]!(10n)
    await Promise.all([third, joined])
    expect(blocks).toHaveLength(3)
  })

  it('keeps nothing when a part fails, and blocks no transaction', async () => {
    let isDown = true
    const { chain, client } = await connect({
      ...BASE_FEE,
      GetLatestBlock: () => {
        if (isDown) {
          throw new RpcError('no', 'INVALID_ARGUMENT')
        }

        return BASE_FEE.GetLatestBlock()
      },
    })
    const error = await catchError(() => client.autosign.warmUp())

    expect(error).toBeInstanceOf(GrpcTransportError)
    expect(WarmUpError.isError(error)).toBe(true)

    isDown = false
    chain.calls.length = 0
    await client.tx.send(SEND_MSG, { confirm: 'broadcast' })

    expect(chain.methods()).toEqual(
      expect.arrayContaining([
        'Account',
        'GranterGrants',
        'GetEipBaseFee',
        'GetLatestBlock',
      ]),
    )
    expect(chain.sent).toHaveLength(2)
  })

  it('needs a session key, but not the gas price', async () => {
    const { client } = await connect({
      GetLatestBlock: BASE_FEE.GetLatestBlock,
    })

    await client.autosign.warmUp()
    await client.autosign.clearLocalKey()

    expect(await catchError(() => client.autosign.warmUp())).toBeInstanceOf(
      AutosignNotReadyError,
    )
  })
})

describe('vault failures', () => {
  const locked = () => Promise.reject(new Error('The database is locked'))
  const corrupt = () =>
    Promise.reject(new AutosignVaultError('Corrupt', { isCorrupt: true }))

  it.each([{ version: 'v1' }, { version: 'ephemeral' }] as const)(
    'never have setup replace a $version key that may be fine',
    async (derivation) => {
      const vault = memoryVault()
      const chain = createAuthzChain()
      const client = createClient(chain, { vault, derivation })
      const first = await client.autosign.setup(GRANT_TX)
      const set = vi.spyOn(vault, 'set')

      vi.spyOn(vault, 'get').mockImplementationOnce(locked)

      const error = await catchError(() => client.autosign.setup(GRANT_TX))

      expect(error).toBeInstanceOf(AutosignVaultError)
      expect(error).toMatchObject({ isCorrupt: false })
      expect(set).not.toHaveBeenCalled()
      expect(chain.sent).toHaveLength(1)
      expect(await client.autosign.getSessionAddress()).toBe(
        first.sessionAddress,
      )
    },
  )

  it('have setup derive a corrupt key again', async () => {
    const vault = memoryVault()
    const chain = createAuthzChain()
    const client = createClient(chain, { vault })
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    vi.spyOn(vault, 'get').mockImplementationOnce(corrupt)

    expect(await client.autosign.setup(GRANT_TX)).toEqual({ sessionAddress })
  })

  it('never have setup replace a corrupt ephemeral key', async () => {
    const vault = { ...memoryVault(), get: corrupt }
    const set = vi.spyOn(vault, 'set')
    const client = createClient(createAuthzChain(), {
      vault,
      derivation: { version: 'ephemeral' },
    })

    await expect(client.autosign.setup(GRANT_TX)).rejects.toThrow(
      AutosignVaultError,
    )
    expect(set).not.toHaveBeenCalled()
  })

  it.each([
    ['locked', locked],
    ['corrupt', corrupt],
  ])('leave transactions to the policy when it is %s', async (_name, get) => {
    const chain = createAuthzChain()
    const vault = { ...memoryVault(), get }

    await createClient(chain, { vault }).tx.send(SEND_MSG, FIXED_TX)
    expect(chain.sent.map(({ signedBy }) => signedBy)).toEqual([PRIMARY])

    await expect(
      createClient(chain, { vault, onIneligible: 'throw' }).tx.send(
        SEND_MSG,
        FIXED_TX,
      ),
    ).rejects.toThrow(AutosignVaultError)
    expect(chain.sent).toHaveLength(1)
  })
})

describe('routing', () => {
  it('routes every scope of the client, but not of the one it extends', async () => {
    const chain = createAuthzChain()
    const original = createBaseClient({
      signer: evmSigner,
      network: testnet,
      transports: chain.transports,
    }).extend(tx())
    const client = original
      .extend(
        autosign({
          now: () => NOW,
          grants: [...SEND_GRANTS, { authorization: generic(EXECUTE_COMPAT) }],
        }),
      )
      .extend(sends())
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.tx.send(SEND_MSG, FIXED_TX)
    await client.sends.send(encodeExecute({ a: {} }))
    await original.tx.send(SEND_MSG, FIXED_TX)

    expect(chain.sent.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      sessionAddress,
      sessionAddress,
      PRIMARY,
    ])
  })

  it('has the session send messages of sdk-ts in a MsgExec', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.tx.send([toSdkMsg(SEND_MSG), SEND_MSG], FIXED_TX)

    const { body } = chain.accepted.at(-1)!
    const [msg] = body.messages

    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)
    expect(body.messages.map(({ typeUrl }) => typeUrl)).toEqual([MSG_EXEC])
    expect(MsgExec.fromBinary(msg!.value)).toEqual({
      grantee: sessionAddress,
      msgs: [SEND_MSG, SEND_MSG].map(({ typeUrl, value }) => ({
        typeUrl,
        value,
      })),
    })
  })

  it('simulates as the session too', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const msg = SEND_MSG

    await client.autosign.setup(GRANT_TX)
    await client.tx.simulate([msg, msg])

    const { request } = chain.calls.find(({ method }) => method === 'Simulate')!
    const { messages } = TxBody.fromBinary(
      TxRaw.fromBinary(request.txBytes).bodyBytes,
    )

    expect(messages.map(({ typeUrl }) => typeUrl)).toEqual([MSG_EXEC])
  })

  const FEE_PAYER_MODE = {
    type: 'feePayer',
    feePayer: OTHER_PRIMARY,
    feePayerSignature: new Uint8Array(64),
  } as const

  it('throws for what is not covered when asked to', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      onIneligible: 'throw',
      grants: [{ authorization: generic(MSG_DELEGATE) }],
    })

    await expect(client.tx.send(SEND_MSG, FIXED_TX)).rejects.toThrow(
      AutosignNotReadyError,
    )
    await client.autosign.setup(GRANT_TX)

    const error = await catchError(() => client.tx.send(SEND_MSG, FIXED_TX))

    expect(error).toBeInstanceOf(AutosignIneligibleError)
    expect(String(error)).toContain(MSG_SEND)
    expect(chain.sent).toHaveLength(1)
  })

  it('does not use the session when an account of yours pays', async () => {
    const chain = createAuthzChain()
    const payerKey = await fromPrivateKey(OTHER_KEY).getAccount()
    const coSign = vi.fn(async () => new Uint8Array(64))
    const feeMode = {
      coSign,
      type: 'feePayer',
      feePayer: OTHER_PRIMARY,
      feePayerPubKey: payerKey.pubKey,
    } as const
    const vault = memoryVault()
    const signer: Signer = {
      ...DIRECT_SIGNER,
      signArbitrary: async () => 'AAAA',
    }
    const fallback = createClient(chain, { vault }, signer)
    const strict = createClient(chain, { vault, onIneligible: 'throw' }, signer)

    await fallback.autosign.setup(GRANT_TX)
    await fallback.tx.send(SEND_MSG, { ...FIXED_TX, feeMode })

    expect(coSign).toHaveBeenCalledTimes(1)
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
    await expect(
      strict.tx.send(SEND_MSG, { ...FIXED_TX, feeMode: FEE_PAYER_MODE }),
    ).rejects.toThrow(AutosignIneligibleError)
  })

  it('pays as configured for the session, unless a call says otherwise', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    })

    await client.autosign.setup(GRANT_TX)
    await client.tx.send(SEND_MSG, FIXED_TX)
    await client.tx.send(SEND_MSG, {
      ...FIXED_TX,
      feeMode: { type: 'direct' },
    })

    expect(chain.sent.map(({ fee }) => fee?.granter)).toEqual(['', PRIMARY, ''])
  })

  it('follows another signer, with the same vault', async () => {
    const chain = createAuthzChain()
    const readOnly = createBaseClient({
      network: testnet,
      transports: chain.transports,
    })
      .extend(autosign({ now: () => NOW, grants: SEND_GRANTS }))
      .extend(tx())
    const first = readOnly.withSigner(evmSigner)
    const { sessionAddress } = await first.autosign.setup(GRANT_TX)
    const second = first.withSigner(otherEvmSigner)

    expect(await second.autosign.getSessionAddress()).toBeUndefined()
    await second.tx.send(encodeSend(OTHER_PRIMARY), FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(OTHER_PRIMARY)

    const other = await second.autosign.setup(GRANT_TX)

    expect(chain.sent.at(-1)?.signedBy).toBe(OTHER_PRIMARY)
    await second.tx.send(encodeSend(OTHER_PRIMARY), FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(other.sessionAddress)
    expect(other.sessionAddress).not.toBe(sessionAddress)
    expect(await readOnly.autosign.getSessionAddress(PRIMARY)).toBe(
      sessionAddress,
    )
  })
})

describe('state', () => {
  it('is not shared between clients that use the same extension', async () => {
    const chain = createAuthzChain()
    const extension = autosign({ now: () => NOW, grants: SEND_GRANTS })
    const connect = () =>
      createBaseClient({
        network: testnet,
        signer: evmSigner,
        transports: chain.transports,
      }).extend(extension)
    const client = connect()
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    expect(
      await client.withSigner(evmSigner).autosign.getSessionAddress(),
    ).toBe(sessionAddress)
    expect(await connect().autosign.getSessionAddress()).toBeUndefined()
  })

  it('knows at once what another client made from it revoked', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)
    const other = client.withSigner(evmSigner)

    await other.tx.send(SEND_MSG, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)

    await client.autosign.revoke({}, GRANT_TX)
    await other.tx.send(SEND_MSG, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
  })
})

describe('cached grants', () => {
  const loadGrants = (cache: GrantCache) =>
    cache.load(PRIMARY, async () => [liveGrant(generic(MSG_SEND))])

  it('are read again after 15 seconds, or when they do not suffice', async () => {
    let now = NOW
    const chain = createAuthzChain()
    const client = createClient(chain, { now: () => now })
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)
    const send = () => client.tx.send(SEND_MSG, FIXED_TX)
    const readsOf = async (run: () => Promise<unknown>) => {
      const before = chain.countGrantReads()

      await run()

      return chain.countGrantReads() - before
    }

    expect(await readsOf(send)).toBe(1)
    expect(await readsOf(send)).toBe(0)

    await client.tx.send(encodeExecute({ a: {} }), FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
    expect(await readsOf(send)).toBe(0)

    now += 15_000
    expect(await readsOf(send)).toBe(1)

    await chain.seed({
      granter: PRIMARY,
      grantee: sessionAddress,
      authorization: generic(EXECUTE_COMPAT),
    })
    expect(
      await readsOf(() => client.tx.send(encodeExecute({ a: {} }), FIXED_TX)),
    ).toBe(1)
    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)
  })

  it('are read again once the calls that were left are used up', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      grants: [{ authorization: compat(calls(2n)) }],
    })
    const reads = []

    await client.autosign.setup(GRANT_TX)

    for (const msg of [{ a: {} }, { b: {} }, { c: {} }]) {
      await client.tx.send(encodeExecute(msg), FIXED_TX)
      reads.push(chain.countGrantReads())
    }

    expect(reads).toEqual([2, 2, 3])
  })

  it('are not used once they are revoked', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    await client.tx.send(SEND_MSG, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)

    await client.autosign.revoke({}, GRANT_TX)
    await client.tx.send(SEND_MSG, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
  })

  it('are not kept when they changed while they were read', async () => {
    const cache = createGrantCache(() => NOW)
    const snapshot = await loadGrants(cache)

    cache.keep(snapshot)
    expect(cache.take(OTHER_PRIMARY)).toBeUndefined()
    cache.keep(snapshot)
    expect(cache.take(PRIMARY)).toBe(snapshot)

    cache.clear(PRIMARY)
    cache.keep(snapshot)
    expect(cache.take(PRIMARY)).toBeUndefined()
  })

  describe('while transactions overlap', () => {
    it('are not kept when fetched before another one ended', async () => {
      const cache = createGrantCache(() => NOW)
      const lease = cache.startSend(await loadGrants(cache))
      const during = await loadGrants(cache)

      lease.finish()
      cache.take(PRIMARY)
      cache.keep(during)
      expect(cache.take(PRIMARY)).toBeUndefined()
      cache.startSend(during).finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
    })

    it('are not kept when they were changed in between', async () => {
      const cache = createGrantCache(() => NOW)
      const lease = cache.startSend(await loadGrants(cache))

      cache.clear(PRIMARY)
      lease.finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
    })

    it('are not kept when the transaction failed after it was accepted', async () => {
      const cache = createGrantCache(() => NOW)
      const lease = cache.startSend(await loadGrants(cache))
      const during = await loadGrants(cache)

      lease.finish()
      lease.invalidate()
      expect(cache.take(PRIMARY)).toBeUndefined()
      cache.keep(during)
      expect(cache.take(PRIMARY)).toBeUndefined()
    })
  })

  it('are read again after transactions at the same time', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)
    const send = () => client.tx.send(SEND_MSG, FIXED_TX)

    await client.autosign.setup(GRANT_TX)
    await Promise.all([send(), send()])

    const reads = chain.countGrantReads()

    await send()
    expect(chain.countGrantReads()).toBe(reads + 1)
    await send()
    expect(chain.countGrantReads()).toBe(reads + 1)
  })

  it('are read again after the chain rejected a transaction', async () => {
    let code = 0
    const chain = createAuthzChain({
      handlers: {
        GetTx: ({ hash }) => ({
          txResponse: {
            code,
            height: 1n,
            txhash: hash,
            codespace: 'authz',
            rawLog: code ? 'authorization not found' : '',
          },
        }),
      },
    })
    const client = createClient(chain)
    const send = () => client.tx.send(SEND_MSG, FIXED_TX)

    await client.autosign.setup(GRANT_TX)
    await send()

    code = 2
    await expect(send()).rejects.toThrow(ChainError)

    const reads = chain.countGrantReads()

    code = 0
    await send()
    expect(chain.countGrantReads()).toBe(reads + 1)
  })

  describe('while a grant change waits for a block', () => {
    const BROADCAST = { ...FIXED_TX, confirm: 'broadcast' } as const
    const SHORT_WAIT = { timeout: 50, pollIntervalMs: 5 }

    const connect = async (
      options: Parameters<typeof createAuthzChain>[0] = {},
    ) => {
      let now = NOW
      const chain = createAuthzChain(options)
      const client = createClient(chain, { now: () => now })
      const { sessionAddress } = await client.autosign.setup(GRANT_TX)

      await chain.seed({
        granter: PRIMARY,
        grantee: SESSION,
        authorization: generic(MSG_SEND),
      })

      const send = async () => {
        await client.tx.send(SEND_MSG, BROADCAST)

        return chain.sent.at(-1)?.signedBy
      }

      return {
        send,
        chain,
        client,
        sessionAddress,
        revokeOther: async () =>
          (await client.autosign.revoke(
            { sessionAddress: SESSION },
            BROADCAST,
          ))!,
        pass: (ms: number) => {
          now += ms
        },
        countReads: async () => {
          const before = chain.countGrantReads()

          await send()
          await send()

          return chain.countGrantReads() - before
        },
      }
    }

    const createRevokeMsg = (client: Client, grantee: string) =>
      client.authz.prepareRevoke({
        grantee,
        granter: PRIMARY,
        msgTypeUrl: MSG_SEND,
      })

    it.each<[string, (client: Client, grantee: string) => Promise<unknown>]>([
      ['autosign.revoke', (client) => client.autosign.revoke({}, BROADCAST)],
      [
        'authz.revoke',
        (client, grantee) =>
          client.authz.revoke({ grantee, msgTypeUrl: MSG_SEND }, BROADCAST),
      ],
      [
        'authz.exec',
        async (client, grantee) =>
          client.authz.exec(
            { msgs: [await createRevokeMsg(client, grantee)] },
            { ...BROADCAST, signWith: 'wallet' },
          ),
      ],
    ])('sees %s without waiting for it', async (_, revoke) => {
      const { send, chain, client, sessionAddress } = await connect()

      chain.pauseBlocks()
      await revoke(client, sessionAddress)
      expect(await send()).toBe(sessionAddress)

      chain.resumeBlocks()
      expect(await send()).toBe(PRIMARY)
    })

    it('stays so after a timeout, until a later wait succeeds', async () => {
      const { chain, countReads, revokeOther } = await connect()

      chain.pauseBlocks()

      const handle = await revokeOther()

      await expect(handle.waitForInclusion(SHORT_WAIT)).rejects.toThrow(
        TimeoutError,
      )
      expect(await countReads()).toBe(2)

      chain.resumeBlocks()
      await handle.waitForInclusion()
      expect(await countReads()).toBe(1)

      await handle.waitForInclusion()
      expect(await countReads()).toBe(0)
    })

    it('stays so when a confirmed send can not tell what happened', async () => {
      const { send, chain, client, sessionAddress } = await connect()

      chain.pauseBlocks()
      await expect(
        client.autosign.revoke({}, { ...GRANT_TX, ...SHORT_WAIT }),
      ).rejects.toThrow(AmbiguousBroadcastError)
      expect(await send()).toBe(sessionAddress)

      chain.resumeBlocks()
      expect(await send()).toBe(PRIMARY)
    })

    it('stays so when the broadcast itself got no answer', async () => {
      let isDown = false
      const { chain, countReads, revokeOther } = await connect({
        handlers: {
          BroadcastTx: () => {
            if (isDown) {
              throw new RpcError('Connection lost', 'UNAVAILABLE')
            }

            return { txResponse: {} }
          },
        },
      })

      chain.pauseBlocks()
      isDown = true
      await expect(revokeOther()).rejects.toThrow(AmbiguousBroadcastError)
      isDown = false
      expect(await countReads()).toBe(2)
    })

    it('ends when the chain rejects the change', async () => {
      let code = 0
      const { countReads, revokeOther } = await connect({
        handlers: {
          GetTx: ({ hash }) => ({
            txResponse: { code, txhash: hash, codespace: 'authz' },
          }),
        },
      })
      const handle = await revokeOther()

      code = 2
      await expect(handle.waitForInclusion()).rejects.toThrow(ChainError)
      expect(await countReads()).toBe(1)
    })

    it('ends after a minute when nobody waits for it', async () => {
      const { pass, chain, countReads, revokeOther } = await connect()

      chain.pauseBlocks()
      await revokeOther()

      pass(59_999)
      expect(await countReads()).toBe(2)
      pass(1)
      expect(await countReads()).toBe(1)
    })

    it('counts every change, for its own wallet', async () => {
      const cache = createGrantCache(() => NOW)
      const isKept = async (granter: string) => {
        cache.keep(await cache.load(granter, async () => []))

        return cache.take(granter) !== undefined
      }
      const [first, second] = [
        cache.trackChange(PRIMARY),
        cache.trackChange(PRIMARY),
      ]
      const during = await loadGrants(cache)

      first.onBroadcast()
      cache.keep(during)
      expect(cache.take(PRIMARY)).toBeUndefined()

      second.onBroadcast()
      expect(await isKept(OTHER_PRIMARY)).toBe(true)

      const pending = await loadGrants(cache)

      first.onSettled()
      first.onSettled()
      expect(await isKept(PRIMARY)).toBe(false)

      second.onSettled()
      cache.keep(pending)
      expect(cache.take(PRIMARY)).toBeUndefined()
      cache.startSend(pending).finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
      expect(await isKept(PRIMARY)).toBe(true)
    })
  })
})

describe('read-only client', () => {
  it('plans for a wallet and forgets its key', async () => {
    const vault = memoryVault()
    const chain = createAuthzChain()
    const client = createBaseClient({
      network: testnet,
      transports: chain.transports,
    }).extend(autosign({ vault, grants: SEND_GRANTS }))

    const { msgs, sessionAddress } = await client.autosign.planGrants({
      granter: PRIMARY,
      sessionAddress: SESSION,
    })

    expect(msgs).toHaveLength(1)
    expect(sessionAddress).toBe(SESSION)

    await vault.set(
      { product: 'injective', network: 'testnet', primaryAddress: PRIMARY },
      createEntry(),
    )
    expect(await client.autosign.getSessionAddress(PRIMARY)).toBeDefined()
    await client.autosign.clearLocalKey(injectiveToEth(PRIMARY))
    expect(await client.autosign.getSessionAddress(PRIMARY)).toBeUndefined()
    expect(Object.keys(client.autosign).sort()).toEqual([
      'clearLocalKey',
      'getSessionAddress',
      'planGrants',
    ])
  })
})

describe('options', () => {
  it.each<[string, Partial<AutosignOptions>]>([
    ['no grants', { grants: [] }],
    ['an empty product', { product: '' }],
    ['an empty origin', { derivation: { version: 'v2', origin: '' } }],
    ['a threshold of the whole duration', { grantDurationSeconds: 60n }],
    ['an empty network', { network: '' }],
    ['an empty domain name', { domainName: '' }],
    ['a clock that is none', { now: 5 as never }],
    ['no duration', { grantDurationSeconds: 0n, renewThresholdSeconds: 0n }],
    ['a duration beyond any date', { grantDurationSeconds: 10n ** 15n }],
    [
      'a fee payer, who signs for the wallet',
      {
        feeMode: {
          type: 'feePayer',
          feePayer: OTHER_PRIMARY,
          feePayerSignature: new Uint8Array(64),
        } as never,
      },
    ],
    [
      'two authorizations of a message type',
      {
        grants: [
          { authorization: compat(calls(1n)) },
          { authorization: compat(calls(2n)) },
        ],
      },
    ],
    [
      'two authorizations of a message type for the same grantee',
      {
        grants: [
          { grantee: RFQ_CONTRACT, authorization: generic(MSG_SEND) },
          {
            authorization: generic(MSG_SEND),
            grantee: injectiveToEth(RFQ_CONTRACT),
          },
        ],
      },
    ],
    ['a policy that does not exist', { onIneligible: 'ask' as never }],
    [
      'a grantee that is no address',
      { grants: [{ grantee: 'x', authorization: generic(MSG_SEND) }] },
    ],
    [
      'an authorization that the chain rejects',
      { grants: [{ authorization: generic(MSG_EXEC) }] },
    ],
  ])('rejects %s', (_name, options) => {
    expect(() => autosign({ grants: SEND_GRANTS, ...options })).toThrow(
      ValidationError,
    )
  })

  it('types what a transaction resolves with', () => {
    expectTypeOf(({ autosign: { grant } }: Client) =>
      grant(),
    ).returns.resolves.toEqualTypeOf<TxReceipt | undefined>()
    expectTypeOf(({ autosign: { revoke } }: Client) =>
      revoke({}, { msgs: [], confirm: 'broadcast' }),
    ).returns.resolves.toEqualTypeOf<BroadcastHandle | undefined>()
    expectTypeOf(({ autosign: { grant } }: Client) =>
      grant({ msgs: [], confirm: 'broadcast' }),
    ).returns.resolves.toEqualTypeOf<BroadcastHandle | undefined>()
    expectTypeOf(({ autosign: { setup } }: Client) =>
      setup({ msgs: async ({ granter }) => (granter ? [] : [SEND_MSG]) }),
    ).returns.resolves.toEqualTypeOf<AutosignSetup<TxReceipt>>()
  })
})
