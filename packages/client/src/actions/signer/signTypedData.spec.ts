import { it, vi, expect, describe } from 'vitest'
import { getAddress, hashTypedData, recoverTypedDataAddress } from 'viem'
import { signTypedData } from './index.js'
import { bytesToHex } from '../../encoding/hex.js'
import { fromPrivateKey } from '../../signers/local.js'
import { createBaseClient } from '../../client/index.js'
import { autosign, memoryVault } from '../../autosign/index.js'
import type { Hex, TypedData, Eip712TypedDataField } from '../../types/index.js'

const PRIVATE_KEY = '01'.repeat(32)
const CONTRACT = '0xcccccccccccccccccccccccccccccccccccccccc'
const SALT = `0x${'ab'.repeat(32)}` as const

const LOGIN = {
  primaryType: 'Login',
  message: { nonce: '1' },
  types: { Login: [{ name: 'nonce', type: 'string' }] },
} as const

const NAME = { name: 'name', type: 'string' }
const VERSION = { name: 'version', type: 'string' }
const CHAIN_ID = { name: 'chainId', type: 'uint256' }
const VERIFYING_CONTRACT = { name: 'verifyingContract', type: 'address' }
const SALT_FIELD = { name: 'salt', type: 'bytes32' }

type ViemTypedData = Parameters<typeof hashTypedData>[0]

const connect = () => {
  const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
  const signWithWallet = vi.spyOn(wallet, 'signTypedData')

  return {
    wallet,
    signWithWallet,
    client: createBaseClient({ signer: wallet }),
  }
}

const recover = (typedData: object, signature: Hex): Promise<Hex> =>
  recoverTypedDataAddress({
    ...(typedData as ViemTypedData),
    signature,
  })

describe('signTypedData without `EIP712Domain`', () => {
  it.each<[string, TypedData['domain'], readonly Eip712TypedDataField[]]>([
    ['no field', {}, []],
    ['a name', { name: 'App' }, [NAME]],
    [
      'no contract and salt',
      { chainId: 1439, version: '1', name: 'App' },
      [NAME, VERSION, CHAIN_ID],
    ],
    [
      'only a contract and a salt',
      { salt: SALT, verifyingContract: CONTRACT },
      [VERIFYING_CONTRACT, SALT_FIELD],
    ],
    [
      'every field, in any order',
      {
        salt: SALT,
        verifyingContract: CONTRACT,
        chainId: 1439n,
        version: '1',
        name: 'App',
      },
      [NAME, VERSION, CHAIN_ID, VERIFYING_CONTRACT, SALT_FIELD],
    ],
    ['an undefined field', { name: 'App', version: undefined }, [NAME]],
  ])('derives it from a domain with %s', async (_name, domain, fields) => {
    const { client, wallet, signWithWallet } = connect()
    const typedData = { ...LOGIN, domain }

    const { signature } = await signTypedData(client, typedData)

    expect(signWithWallet.mock.lastCall![0].types).toEqual({
      ...LOGIN.types,
      EIP712Domain: fields,
    })
    expect(await recover(typedData, signature)).toBe(
      getAddress(await wallet.getAddress()),
    )
  })

  it('omits null domain fields, matching viem', async () => {
    const { client, wallet, signWithWallet } = connect()
    const typedData = {
      ...LOGIN,
      domain: { name: 'App', salt: null },
    }

    const { signature } = await signTypedData(client, typedData)

    expect(signWithWallet.mock.lastCall![0].types).toEqual({
      ...LOGIN.types,
      EIP712Domain: [NAME],
    })
    expect(
      await recover({ ...LOGIN, domain: { name: 'App' } }, signature),
    ).toBe(getAddress(await wallet.getAddress()))
  })

  it('has a digest signer sign the hash that viem computes', async () => {
    const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'digest' })
    const signDigest = vi.spyOn(wallet, 'signDigest')
    const typedData = { ...LOGIN, domain: { name: 'App', chainId: 1 } }

    await signTypedData(createBaseClient({ signer: wallet }), typedData)

    expect(bytesToHex(signDigest.mock.lastCall![0])).toBe(
      hashTypedData(typedData),
    )
  })

  it('signs it with the session', async () => {
    const { wallet, signWithWallet } = connect()
    const client = createBaseClient({ signer: wallet }).extend(
      autosign({
        vault: memoryVault(),
        grants: [
          {
            authorization: {
              type: 'generic',
              msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
            },
          },
        ],
      }),
    )

    await client.autosign.deriveKey()
    signWithWallet.mockClear()

    const typedData = { ...LOGIN, domain: { name: 'App', version: '1' } }
    const session = await client.autosign.getSessionSigner()
    const { address, signature } = await signTypedData(client, typedData, {
      signWith: 'session',
    })

    expect(address).toBe(session.address)
    expect(await session.signTypedData(typedData)).toBe(signature)
    expect(await recover(typedData, signature)).toBe(
      getAddress(session.evmAddress),
    )
    expect(signWithWallet).not.toHaveBeenCalled()
  })
})

describe('signTypedData with `EIP712Domain`', () => {
  it('keeps the order and the types of its fields', async () => {
    const { client, wallet, signWithWallet } = connect()
    const EIP712Domain = [{ name: 'salt', type: 'string' }, CHAIN_ID, NAME]
    const typedData = {
      ...LOGIN,
      types: { ...LOGIN.types, EIP712Domain },
      domain: { name: 'App', version: '1', chainId: 1, salt: '0' },
    }

    const { signature } = await signTypedData(client, typedData)

    expect(signWithWallet.mock.lastCall![0].types).toEqual(typedData.types)
    expect(await recover(typedData, signature)).toBe(
      getAddress(await wallet.getAddress()),
    )
  })
})
