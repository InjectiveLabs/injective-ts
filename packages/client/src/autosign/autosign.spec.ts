import { sha256 } from '@noble/hashes/sha2'
import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { RpcError } from '@protobuf-ts/runtime-rpc'
import { it, vi, expect, describe, expectTypeOf } from 'vitest'
import { MsgRevoke } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import {
  TxRaw,
  TxBody,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { GenericAuthorization as GenericAuthorizationPb } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { tx } from '../actions/tx/index.js'
import { bank } from '../actions/bank/index.js'
import { wasm } from '../actions/wasm/index.js'
import { bytesToHex } from '../encoding/hex.js'
import { authz } from '../actions/authz/index.js'
import { createGrantCache } from './grantCache.js'
import { toSessionAddress } from './derivation.js'
import { fromPrivateKey } from '../signers/local.js'
import { hashTypedData } from '../encoding/eip712.js'
import { createBaseClient } from '../client/index.js'
import { prepareSend } from '../actions/bank/index.js'
import { prepareExecute } from '../actions/wasm/index.js'
import { mainnet, testnet, CLIENT_PATCH } from '../types/index.js'
import { ethToInjective, injectiveToEth } from '../encoding/index.js'
import { FIXED_TX, catchError, createTestChain } from '../actions/testing.js'
import { decodeExec, createAuthzChain, createFakeIndexedDb } from './testing.js'
import {
  ChainError,
  SignerError,
  AutosignError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AutosignVaultError,
  AutosignNotReadyError,
  AutosignIneligibleError,
} from '../errors/index.js'
import {
  autosign,
  diffGrants,
  GrantError,
  memoryVault,
  prepareRevokes,
  indexedDbVault,
  deriveAutosignKey,
  buildAutosignPayload,
  checkMsgsEligibility,
  buildAutosignTypedData,
  generateEphemeralAutosignKey,
  deriveAutosignKeyFromSignature,
} from './index.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type {
  KeyVault,
  AutosignOptions,
  AutosignGrantSpec,
  DeterministicAutosignDerivation,
} from './index.js'
import type {
  Signer,
  TxReceipt,
  EncodedMsg,
  ClientContext,
  BroadcastHandle,
  InjectiveTypedData,
} from '../types/index.js'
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

const TRANSFER = { to: RECIPIENT, amount: 5n, denom: 'inj' }

const SEND_MSG = await prepareSend(createTestChain().reader, {
  ...TRANSFER,
  from: PRIMARY,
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
      name: 'B: the production of True Current',
      ...VECTOR_B,
      key: '0x9761330334f595fceed113a47330a05418b93302c176deb66de7faad3c71aa39',
      address: 'inj1kct2ux9snl5l2y7lr648d8uhk3ncu4zr9fltmm',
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
      '0x4a030c3987bf365a3fb5d72327ea059bee7bc830c7c7fa02514aa3aa72bfbaeb',
      '0x6b285a39a296e7e90e993d8bc3f5967888c771cd374157dfdc6bb6d43ec74bf47df04fa479da859f3be210615d3db1ac5631417301bd15ebd6ad911d0b4c8744',
      '0xc9465698d78b23f75a5b81f40bc9ffaf383916ba472186d68bee6d4a9ec19dde',
    ],
    [
      VECTOR_B.payload,
      '0x67f27b85c84e420706ba92fa411eeb67d3df8664c79f0d80b514a489d06757fa',
      VECTOR_B.signature,
      '0xa3d9806c4377ab648821c1a35015acf045e045f78db6510763a77107929087a8',
    ],
  ])('falls back to index 1 for %s', async (payload, salt, signature, key) => {
    vi.spyOn(secp256k1.utils, 'isValidPrivateKey').mockReturnValueOnce(false)

    expect(bytesToHex(sha256(utf8ToBytes(payload)))).toBe(salt)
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

      expect(error).toBeInstanceOf(SignerError)
      expect(String(error)).toContain(OTHER_PRIMARY)
    }

    expect(await client.autosign.getSessionAddress()).toBeUndefined()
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

      expect(error).toBeInstanceOf(SignerError)
      expect(String(error)).toContain(OTHER_PRIMARY)
    },
  )

  it.each([undefined, null, 5, { signature: '0x00' }, new Uint8Array(65)])(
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

  it('reports that the user rejected it', async () => {
    const signer: Signer = {
      ...evmSigner,
      signTypedData: async () => {
        throw Object.assign(new Error('no'), { code: 4001 })
      },
    }

    await expect(
      deriveAutosignKey(createBaseClient({ signer })),
    ).rejects.toThrow(UserRejectedError)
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
    const addresses = await Promise.all([
      derive({ version: 'v1' }),
      derive(v2),
      derive({ ...v2, origin: 'https://b.example' }),
      derive(v2, testnet),
    ])

    expect(new Set(addresses).size).toBe(addresses.length)
    expect(await derive(v2)).toBe(addresses[1])
  })

  it('shows the origin and the chain in the text, not in the domain', () => {
    const payload = buildAutosignPayload({
      version: 'v2',
      origin: 'https://a.example',
      injectiveAddress: PRIMARY,
      chainId: mainnet.chainId,
    })

    expect(payload).toBe(
      `injective session key v2 | injective-1 | https://a.example | ${PRIMARY}`,
    )
    expect(buildAutosignTypedData({ payload, version: 'v2' })).toMatchObject({
      domain: { name: 'Injective', version: '2' },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
        ],
      },
    })
    expect(
      buildAutosignTypedData({ payload, version: 'v2' }).domain,
    ).not.toHaveProperty('chainId')
    expect(buildAutosignTypedData({ payload }).domain).toEqual({
      name: 'Injective',
    })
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

it('generates a random key each time', () => {
  const [first, second] = [
    generateEphemeralAutosignKey(),
    generateEphemeralAutosignKey(),
  ]

  expect(first).toHaveLength(32)
  expect(toSessionAddress(first)).not.toBe(toSessionAddress(second))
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
  const { reader } = createTestChain()
  const send = SEND_MSG
  const execute = (
    msg: object,
    { inj = 0n, isCompat = true, contract = CONTRACT } = {},
  ) =>
    prepareExecute(reader, {
      msg,
      contract,
      sender: PRIMARY,
      compat: isCompat,
      funds: inj > 0n ? [{ denom: 'inj', amount: inj }] : [],
    })
  const check = (msgs: readonly EncodedMsg[], ...grants: AuthzGrant[]) =>
    checkMsgsEligibility(msgs, grants, SESSION, NOW).eligible

  it('takes an active grant of the session for every message', async () => {
    const grant = liveGrant(generic(MSG_SEND))
    const swap = await execute({ swap: {} })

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
      const swap = await execute({ swap: {} }, { isCompat })
      const paid = await execute({ swap: {} }, { isCompat, inj: 3n })
      const other = await execute({ claim: {} }, { isCompat })
      const both = await execute({ swap: {}, claim: {} }, { isCompat })
      const elsewhere = await execute(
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
    .extend(bank())
    .extend(wasm())
    .extend(authz())
    .extend(autosign({ now: () => NOW, grants: SEND_GRANTS, ...options }))

type Client = ReturnType<typeof createClient>

const GRANT_TX = { gas: FIXED_TX.gas, timeoutHeight: FIXED_TX.timeoutHeight }

describe('lifecycle', () => {
  it('sets up, reports, revokes and clears, one at a time', async () => {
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
    await client.autosign.clearLocalKey()

    expect(chain.live()).toHaveLength(2)
    expect(await client.autosign.getSessionAddress()).toBeUndefined()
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
    expect(chain.countGrantReads()).toBe(3)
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
      () => client.bank.send(TRANSFER, FIXED_TX),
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
    await expect(client.autosign.revoke({}, GRANT_TX)).rejects.toThrow(
      AutosignNotReadyError,
    )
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
        client.extend(tx()).autosign.setup(GRANT_TX),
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

    await createClient(chain, { vault }).bank.send(TRANSFER, FIXED_TX)
    expect(chain.sent.map(({ signedBy }) => signedBy)).toEqual([PRIMARY])

    await expect(
      createClient(chain, { vault, onIneligible: 'throw' }).bank.send(
        TRANSFER,
        FIXED_TX,
      ),
    ).rejects.toThrow(AutosignVaultError)
    expect(chain.sent).toHaveLength(1)
  })
})

describe('routing', () => {
  it.each(['before', 'after'])(
    'signs with the session, with the scope %s autosign',
    async (position) => {
      const chain = createAuthzChain()
      const signTypedData = vi.fn(evmSigner.signTypedData)
      const base = createBaseClient({
        network: testnet,
        transports: chain.transports,
        signer: { ...evmSigner, signTypedData },
      })
      const extension = autosign({ now: () => NOW, grants: SEND_GRANTS })
      const client =
        position === 'before'
          ? base.extend(bank()).extend(extension)
          : base.extend(extension).extend(bank())
      const { sessionAddress } = await client.autosign.setup(GRANT_TX)

      signTypedData.mockClear()
      await client.bank.send(TRANSFER, FIXED_TX)

      const tx = chain.sent.at(-1)
      const { msgs, grantee } = decodeExec(tx)
      const expected = await prepareSend(client, { from: PRIMARY, ...TRANSFER })

      expect(signTypedData).not.toHaveBeenCalled()
      expect(tx).toMatchObject({
        signedBy: sessionAddress,
        isDirectSignature: true,
      })
      expect(grantee).toBe(sessionAddress)
      expect(msgs).toEqual([{ typeUrl: MSG_SEND, value: expected.value }])
    },
  )

  it('simulates as the session too', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain).extend(tx())
    const msg = await client.bank.prepareSend(TRANSFER)

    await client.autosign.setup(GRANT_TX)
    await client.tx.simulate([msg, msg])

    const { request } = chain.calls.find(({ method }) => method === 'Simulate')!
    const { messages } = TxBody.fromBinary(
      TxRaw.fromBinary(request.txBytes).bodyBytes,
    )

    expect(messages.map(({ typeUrl }) => typeUrl)).toEqual([MSG_EXEC])
  })

  it('checks the contract, the key and the calls that are left', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      onIneligible: 'throw',
      grants: [
        {
          authorization: compat(calls(1n), {
            keys: ['swap'],
            type: 'acceptedKeys',
          }),
        },
      ],
    })
    const swap = { contract: CONTRACT, msg: { swap: {} } }
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)

    for (const request of [
      { ...swap, msg: { claim: {} } },
      { ...swap, contract: RFQ_CONTRACT },
      { ...swap, compat: false },
    ]) {
      await expect(client.wasm.execute(request, FIXED_TX)).rejects.toThrow(
        AutosignIneligibleError,
      )
    }

    await client.wasm.execute(swap, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)
    expect(decodeExec(chain.sent.at(-1)).msgs[0]?.typeUrl).toBe(EXECUTE_COMPAT)

    await client.autosign.revoke({}, GRANT_TX)
    await expect(client.wasm.execute(swap, FIXED_TX)).rejects.toThrow(
      AutosignIneligibleError,
    )
  })

  const FEE_PAYER_MODE = {
    type: 'feePayer',
    feePayer: OTHER_PRIMARY,
    feePayerSignature: new Uint8Array(64),
  } as const

  it('leaves what is not covered to the wallet', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      grants: [{ authorization: generic(MSG_DELEGATE) }],
    })

    await client.bank.send(TRANSFER, FIXED_TX)
    await client.autosign.setup(GRANT_TX)
    await client.bank.send(TRANSFER, FIXED_TX)

    expect(chain.sent.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      PRIMARY,
      PRIMARY,
    ])
    expect(chain.sent.at(-1)?.msgs[0]?.typeUrl).toBe(MSG_SEND)
  })

  it('throws for what is not covered when asked to', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      onIneligible: 'throw',
      grants: [{ authorization: generic(MSG_DELEGATE) }],
    })

    await expect(client.bank.send(TRANSFER, FIXED_TX)).rejects.toThrow(
      AutosignNotReadyError,
    )
    await client.autosign.setup(GRANT_TX)

    const error = await catchError(() => client.bank.send(TRANSFER, FIXED_TX))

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
    await fallback.bank.send(TRANSFER, { ...FIXED_TX, feeMode })

    expect(coSign).toHaveBeenCalledTimes(1)
    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
    await expect(
      strict.bank.send(TRANSFER, { ...FIXED_TX, feeMode: FEE_PAYER_MODE }),
    ).rejects.toThrow(AutosignIneligibleError)
  })

  it('pays as configured for the session, unless a call says otherwise', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain, {
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    })

    await client.autosign.setup(GRANT_TX)
    await client.bank.send(TRANSFER, FIXED_TX)
    await client.bank.send(TRANSFER, {
      ...FIXED_TX,
      feeMode: { type: 'direct' },
    })

    expect(chain.sent.map(({ fee }) => fee?.granter)).toEqual(['', PRIMARY, ''])
  })

  it('asks the wallet for grants that others get, not the session', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain)

    await client.autosign.setup(GRANT_TX)
    await client.authz.grant(
      { grantee: RFQ_CONTRACT, authorization: generic(MSG_SEND) },
      FIXED_TX,
    )

    expect(chain.sent.at(-1)?.signedBy).toBe(PRIMARY)
  })

  it('sets up with the wallet, whatever routes the client later', async () => {
    const chain = createAuthzChain()
    const client = createClient(chain).extend((_context: ClientContext) => ({
      [CLIENT_PATCH]: {
        txRouter: async () => {
          throw new Error('Expected no routing')
        },
      },
    }))

    await client.autosign.setup(GRANT_TX)
    expect(chain.sent[0]?.signedBy).toBe(PRIMARY)
  })

  it('follows another signer, with the same vault', async () => {
    const chain = createAuthzChain()
    const readOnly = createBaseClient({
      network: testnet,
      transports: chain.transports,
    })
      .extend(autosign({ now: () => NOW, grants: SEND_GRANTS }))
      .extend(bank())
    const first = readOnly.withSigner(evmSigner)
    const { sessionAddress } = await first.autosign.setup(GRANT_TX)
    const second = first.withSigner(otherEvmSigner)

    expect(await second.autosign.getSessionAddress()).toBeUndefined()
    await second.bank.send(TRANSFER, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(OTHER_PRIMARY)

    const other = await second.autosign.setup(GRANT_TX)

    expect(chain.sent.at(-1)?.signedBy).toBe(OTHER_PRIMARY)
    await second.bank.send(TRANSFER, FIXED_TX)
    expect(chain.sent.at(-1)?.signedBy).toBe(other.sessionAddress)
    expect(other.sessionAddress).not.toBe(sessionAddress)
    expect(await readOnly.autosign.getSessionAddress(PRIMARY)).toBe(
      sessionAddress,
    )
  })
})

describe('cached grants', () => {
  it('are read again after 15 seconds, or when they do not suffice', async () => {
    let now = NOW
    const chain = createAuthzChain()
    const client = createClient(chain, { now: () => now })
    const { sessionAddress } = await client.autosign.setup(GRANT_TX)
    const send = () => client.bank.send(TRANSFER, FIXED_TX)
    const readsOf = async (run: () => Promise<unknown>) => {
      const before = chain.countGrantReads()

      await run()

      return chain.countGrantReads() - before
    }

    expect(await readsOf(send)).toBe(1)
    expect(await readsOf(send)).toBe(0)

    await client.wasm.execute({ contract: CONTRACT, msg: { a: {} } }, FIXED_TX)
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
      await readsOf(() =>
        client.wasm.execute({ contract: CONTRACT, msg: { a: {} } }, FIXED_TX),
      ),
    ).toBe(1)
    expect(chain.sent.at(-1)?.signedBy).toBe(sessionAddress)
  })

  it('are not kept when they changed while they were read', async () => {
    const cache = createGrantCache(
      async () => [liveGrant(generic(MSG_SEND))],
      () => NOW,
    )
    const snapshot = await cache.fetch(PRIMARY)

    cache.keep(snapshot)
    expect(cache.take(OTHER_PRIMARY)).toBeUndefined()
    cache.keep(snapshot)
    expect(cache.take(PRIMARY)).toBe(snapshot)

    cache.clear()
    cache.keep(snapshot)
    expect(cache.take(PRIMARY)).toBeUndefined()
  })

  describe('while transactions overlap', () => {
    const createCache = () =>
      createGrantCache(
        async () => [liveGrant(generic(MSG_SEND))],
        () => NOW,
      )

    it('are kept after a transaction of its own', async () => {
      const cache = createCache()
      const lease = cache.startSend(await cache.fetch(PRIMARY))

      expect(cache.take(PRIMARY)).toBeUndefined()
      lease.finish()
      expect(cache.take(PRIMARY)?.grants).toHaveLength(1)
    })

    it('are not kept when fetched before another one started', async () => {
      const cache = createCache()
      const [first, second] = [
        await cache.fetch(PRIMARY),
        await cache.fetch(PRIMARY),
      ]
      const firstLease = cache.startSend(first)

      cache.keep(second)
      expect(cache.take(PRIMARY)).toBeUndefined()

      const secondLease = cache.startSend(second)

      firstLease.finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
      secondLease.finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
    })

    it('are not kept when fetched before another one ended', async () => {
      const cache = createCache()
      const lease = cache.startSend(await cache.fetch(PRIMARY))
      const during = await cache.fetch(PRIMARY)

      lease.finish()
      cache.take(PRIMARY)
      cache.keep(during)
      expect(cache.take(PRIMARY)).toBeUndefined()
      cache.startSend(during).finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
    })

    it('are not kept when they were changed in between', async () => {
      const cache = createCache()
      const lease = cache.startSend(await cache.fetch(PRIMARY))

      cache.clear()
      lease.finish()
      expect(cache.take(PRIMARY)).toBeUndefined()
    })

    it('are not kept when the transaction failed after it was accepted', async () => {
      const cache = createCache()
      const lease = cache.startSend(await cache.fetch(PRIMARY))
      const during = await cache.fetch(PRIMARY)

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
    const send = () => client.bank.send(TRANSFER, FIXED_TX)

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
    const onStatus = vi.fn()
    const client = createClient(chain)
    const send = () => client.bank.send(TRANSFER, { ...FIXED_TX, onStatus })

    await client.autosign.setup(GRANT_TX)
    await send()
    expect(onStatus.mock.calls.map(([{ stage }]) => stage)).toEqual([
      'signing',
      'broadcast',
      'included',
    ])

    code = 2
    await expect(send()).rejects.toThrow(ChainError)

    const reads = chain.countGrantReads()

    code = 0
    await send()
    expect(chain.countGrantReads()).toBe(reads + 1)
  })
})

describe('read-only client', () => {
  it('plans for a wallet and forgets its key, without a router', async () => {
    const vault = memoryVault()
    const chain = createAuthzChain()
    const client = createBaseClient({
      network: testnet,
      transports: chain.transports,
    }).extend(autosign({ vault, grants: SEND_GRANTS }))

    await expect(
      client.autosign.planGrants({ granter: PRIMARY }),
    ).rejects.toThrow(AutosignNotReadyError)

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

  it('takes the same message type for another grantee', () => {
    expect(() =>
      autosign({
        grants: [
          ...SEND_GRANTS,
          { grantee: RFQ_CONTRACT, authorization: generic(MSG_SEND) },
        ],
      }),
    ).not.toThrow()
  })

  it('types what a transaction resolves with', () => {
    expectTypeOf(({ autosign: { grant } }: Client) =>
      grant(),
    ).returns.resolves.toEqualTypeOf<TxReceipt | undefined>()
    expectTypeOf(({ autosign: { revoke } }: Client) =>
      revoke({}, { confirm: 'broadcast' }),
    ).returns.resolves.toEqualTypeOf<BroadcastHandle | undefined>()
  })
})
