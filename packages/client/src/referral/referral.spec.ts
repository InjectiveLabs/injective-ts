import { it, expect, describe } from 'vitest'
import { recoverTypedDataAddress } from 'viem'
import { autosign } from '@injectivelabs/client/autosign'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { referral, SignCreateCodeError } from '@injectivelabs/client/referral'
import { ethToInjective, injectiveToEth } from '@injectivelabs/client/encoding'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  testnet,
  forkNetwork,
  ValidationError,
  createBaseClient,
  UnexpectedResponseError,
} from '@injectivelabs/client'
import { FIXED_TX, catchError, createTestChain } from '../actions/testing.js'
import type { ReferralConfig } from '@injectivelabs/client/referral'

const PRIVATE_KEY = '01'.repeat(32)
const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })
const ACCOUNT = ethToInjective(await wallet.getAddress())
const REFERRER = 'inj17gkuet8f6pssxd8nycm3qr9d9y699rupv6397z'
const TESTNET_CONTRACT = 'inj13m90md73kyg90rmuluvjj7qcukeltrkdvs90jl'

const toJson = (bytes: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(bytes))

const setUp = (
  answers: Record<string, unknown> = {},
  config?: ReferralConfig,
) => {
  const chain = createTestChain({
    SmartContractState: ({ queryData }) => {
      const [name] = Object.keys(toJson(queryData))

      return { data: Buffer.from(JSON.stringify(answers[name!] ?? null)) }
    },
  })
  const reader = chain.client.extend(referral(config))

  return { ...chain, reader, client: reader.withSigner(wallet) }
}

const recoverReferrer = ({
  code,
  chainId,
  signature,
  expiresAt,
}: {
  readonly code: string
  readonly chainId: number
  readonly expiresAt: Date
  readonly signature: `0x${string}`
}) =>
  recoverTypedDataAddress({
    signature,
    primaryType: 'CreateReferrerCode',
    domain: { name: 'TC Referrals', version: '1', chainId },
    types: {
      CreateReferrerCode: [
        { name: 'referrer', type: 'address' },
        { name: 'code', type: 'string' },
        { name: 'expiresAt', type: 'uint64' },
      ],
    },
    message: {
      code,
      referrer: injectiveToEth(ACCOUNT),
      expiresAt: BigInt(expiresAt.getTime()),
    },
  })

describe('reading referrals', () => {
  it('finds who referred an account, and the code of a referrer', async () => {
    const { calls, reader } = setUp({
      get_code_by_referrer: { code: 'BULLISH' },
      get_referral: { code: 'BULLISH', referrer: REFERRER },
    })

    expect(
      await reader.referral.fetchReferral({ address: injectiveToEth(ACCOUNT) }),
    ).toEqual({ code: 'BULLISH', referrer: REFERRER })
    expect(await reader.referral.fetchCode({ referrer: REFERRER })).toBe(
      'BULLISH',
    )
    expect(
      calls.map(({ request }) => [request.address, toJson(request.queryData)]),
    ).toEqual([
      [TESTNET_CONTRACT, { get_referral: { invitee: ACCOUNT } }],
      [TESTNET_CONTRACT, { get_code_by_referrer: { referrer: REFERRER } }],
    ])
  })

  it('has nothing for an account without a referral', async () => {
    const { referral: scope } = setUp().reader

    expect(await scope.fetchReferral({ address: ACCOUNT })).toBeUndefined()
    expect(await scope.fetchCode({ referrer: ACCOUNT })).toBeUndefined()
  })

  it('does not pass on an answer that it does not know', async () => {
    const { referral: scope } = setUp({
      get_referral: { code: 1 },
      get_code_by_referrer: 'BULLISH',
    }).reader

    await expect(scope.fetchReferral({ address: ACCOUNT })).rejects.toThrow(
      UnexpectedResponseError,
    )
    await expect(scope.fetchCode({ referrer: ACCOUNT })).rejects.toThrow(
      UnexpectedResponseError,
    )
  })

  it('uses the contract of the configuration', async () => {
    const { calls, reader } = setUp(
      {},
      { contracts: { [testnet.chainId]: REFERRER } },
    )

    await reader.referral.fetchCode({ referrer: ACCOUNT })

    expect(calls[0]!.request.address).toBe(REFERRER)
    expect(() => referral({ contracts: { a: 'invalid' } })).toThrow(
      ValidationError,
    )
  })

  it('needs a contract on a chain that it does not know', async () => {
    const network = forkNetwork(testnet, { chainId: 'injective-9' })
    const client = createBaseClient({ network }).extend(referral())

    await expect(
      client.referral.fetchCode({ referrer: ACCOUNT }),
    ).rejects.toThrow('injective-9')
  })
})

describe('applying a code', () => {
  it('registers the signer with the contract', async () => {
    const { client, accepted } = setUp()
    const { txHash } = await client.referral.applyCode(
      { code: 'BULLISH' },
      FIXED_TX,
    )
    const [{ hash, body }] = accepted as [(typeof accepted)[number]]

    expect(txHash).toBe(hash)
    expect(body.messages).toHaveLength(1)
    expect(
      MsgExecuteContractCompat.fromBinary(body.messages[0]!.value),
    ).toEqual({
      funds: '0',
      sender: ACCOUNT,
      contract: TESTNET_CONTRACT,
      msg: '{"register_invitee":{"code":"BULLISH"}}',
    })
  })

  it('rejects a code that can not exist, and another invitee', async () => {
    const { calls, client } = setUp()

    for (const code of ['BULL', 'a'.repeat(33), 'BULL-ISH', '']) {
      await expect(client.referral.applyCode({ code })).rejects.toThrow(
        ValidationError,
      )
    }

    await expect(
      client.referral.applyCode({
        code: 'BULLISH',
        ...{ invitee: REFERRER },
      }),
    ).rejects.toThrow(ValidationError)
    expect(calls).toEqual([])
  })

  it('can be prepared for any account without a signer', async () => {
    const { reader } = setUp()
    const { value } = await reader.referral.prepareApplyCode({
      code: 'BULLISH',
      invitee: REFERRER,
    })

    expect(MsgExecuteContractCompat.fromBinary(value).sender).toBe(REFERRER)
  })
})

describe('creating a code', () => {
  it('signs for the chain of the wallet, and sends nothing', async () => {
    const { calls, reader } = setUp()
    const connected = {
      ...wallet,
      signsForAnyChain: false,
      getChainId: async () => testnet.ethereumChainId,
    }
    const before = Date.now()
    const signed = await reader
      .withSigner(connected)
      .referral.signCreateCode({ code: 'BULLISH' })
    const { expiresAt, evmChainId } = signed

    expect(signed).toMatchObject({ code: 'BULLISH', referrer: ACCOUNT })
    expect(evmChainId).toBe(testnet.ethereumChainId)
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(300_000)
    expect(expiresAt.getTime() - before).toBeLessThan(310_000)
    expect(await recoverReferrer({ ...signed, chainId: evmChainId })).toBe(
      await wallet.getAddress(),
    )
    expect(calls).toEqual([])
  })

  it('can be signed by the session for the primary wallet', async () => {
    const { reader } = setUp()
    const client = reader
      .extend(
        autosign({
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
      .withSigner(wallet)
    const { sessionAddress } = await client.autosign.deriveKey()
    const signed = await client.referral.signCreateCode(
      { code: 'BULLISH' },
      { signWith: 'session' },
    )

    expect(signed.referrer).toBe(ACCOUNT)
    expect(signed.evmChainId).toBe(testnet.evmChainId)
    expect(
      await recoverReferrer({ ...signed, chainId: testnet.evmChainId }),
    ).toBe(injectiveToEth(sessionAddress))
  })

  it('expires within 10 minutes', async () => {
    const { client } = setUp()
    const sign = (ms: number) =>
      client.referral.signCreateCode({
        code: 'BULLISH',
        expiresAt: new Date(Date.now() + ms),
      })

    await expect(sign(11 * 60_000)).rejects.toThrow(ValidationError)
    await expect(sign(-1)).rejects.toThrow(ValidationError)
    expect((await sign(9 * 60_000)).code).toBe('BULLISH')
  })

  it('is not possible with a Cosmos wallet', async () => {
    const { reader } = setUp()
    const client = reader.withSigner({
      type: 'cosmos-amino',
      getAccount: async () => ({
        address: ACCOUNT,
        pubKey: new Uint8Array(33),
      }),
      signAmino: async () => {
        throw new Error('Expected no request')
      },
    })
    const error = await catchError(() =>
      client.referral.signCreateCode({ code: 'BULLISH' }),
    )

    expect(error).toBeInstanceOf(ValidationError)
    expect(SignCreateCodeError.isError(error)).toBe(true)
  })
})
