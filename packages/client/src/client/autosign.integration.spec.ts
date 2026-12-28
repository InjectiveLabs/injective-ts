import { bech32 } from '@scure/base'
import { it, expect, describe } from 'vitest'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { ethToInjective } from '@injectivelabs/client/encoding'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import { bank as bankScope } from '@injectivelabs/client/actions/bank'
import { wasm as wasmScope } from '@injectivelabs/client/actions/wasm'
import { authz as authzScope } from '@injectivelabs/client/actions/authz'
import { isSigningClient, createBaseClient } from '@injectivelabs/client'
import { staking as stakingScope } from '@injectivelabs/client/actions/staking'
import { feegrant as feegrantScope } from '@injectivelabs/client/actions/feegrant'
import { MsgSend } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/bank/v1beta1/tx_pb'
import {
  bank,
  wasm,
  authz,
  staking,
  feegrant,
} from '@injectivelabs/client/actions'
import { MsgDelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import {
  HEIGHT,
  PRIMARY,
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

const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const VALIDATOR = bech32.encode(
  'injvaloper',
  bech32.toWords(new Uint8Array(20).fill(2)),
)

const TRANSFER = { to: RECIPIENT, amount: '1.5', denom: 'inj' }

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
    .extend(bank())
    .extend(authz())
    .extend(feegrant())
    .extend(staking())
    .extend(wasm())
    .extend(autosign({ grants: GRANTS, ...autosignOptions }))

describe('the chain scopes with autosign', () => {
  it('offers the same scopes from every entry point', () => {
    expect([bank, wasm, authz, staking, feegrant]).toEqual([
      bankScope,
      wasmScope,
      authzScope,
      stakingScope,
      feegrantScope,
    ])
  })

  it('signs with the session what it was granted, and the rest with the wallet', async () => {
    const node = createNode()
    const primary = createWallet()
    const readOnly = connect(node, {
      feeMode: { type: 'feeGrant', granter: PRIMARY },
    })
    const client = readOnly.withSigner(primary.wallet)

    expect(isSigningClient(readOnly)).toBe(false)
    expect(isSigningClient(client)).toBe(true)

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

    await client.feegrant.grant({
      grantee: sessionAddress,
      allowance: { type: 'basic' },
    })

    expect(toTypeUrls(node.last().msgs)).toEqual([GRANT_ALLOWANCE])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)
    expect(primary.signTypedData).toHaveBeenCalledTimes(3)

    await client.bank.send(TRANSFER)

    const sent = decodeExec(node.last())

    expect(sent.grantee).toBe(sessionAddress)
    expect(toTypeUrls(sent.msgs)).toEqual([MSG_SEND])
    expect(MsgSend.fromBinary(sent.msgs[0]!.value)).toEqual({
      fromAddress: PRIMARY,
      toAddress: RECIPIENT,
      amount: [{ denom: 'inj', amount: '1500000000000000000' }],
    })

    await client.wasm.execute({ contract: CONTRACT, msg: { swap: {} } })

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

    await client.staking.delegate({ validator: VALIDATOR, amount: '2' })

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_DELEGATE])
    expect(MsgDelegate.fromBinary(node.last().msgs[0]!.value)).toEqual({
      delegatorAddress: PRIMARY,
      validatorAddress: VALIDATOR,
      amount: { denom: 'inj', amount: '2000000000000000000' },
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

    await client.bank.send(TRANSFER)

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

    await client.bank.send(TRANSFER)

    expect(toTypeUrls(node.last().msgs)).toEqual([MSG_SEND])
    expect(isSignedByWallet(node.last(), primary)).toBe(true)

    expect(await client.autosign.setup()).toEqual({ sessionAddress })
    expect(node.accepted).toHaveLength(2)

    await client.bank.send(TRANSFER)

    expect(decodeExec(node.last()).grantee).toBe(sessionAddress)
    expect(isSignedDirectly(node.last())).toBe(true)
  })

  it('works with a direct signer and an ephemeral session key', async () => {
    const node = createNode()
    const client = connect(node, {
      derivation: { version: 'ephemeral' },
    }).withSigner(fromPrivateKey(PRIVATE_KEY))
    const { sessionAddress } = await client.autosign.setup()

    await client.bank.send(TRANSFER)
    await client.staking.delegate({ validator: VALIDATOR, amount: 1n })

    expect(node.accepted.map(({ signedBy }) => signedBy)).toEqual([
      PRIMARY,
      sessionAddress,
      PRIMARY,
    ])
    expect(node.accepted.every(isSignedDirectly)).toBe(true)
  })
})
