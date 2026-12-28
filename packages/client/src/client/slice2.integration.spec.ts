import { bech32 } from '@scure/base'
import { it, vi, expect, describe } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { autosign, memoryVault } from '@injectivelabs/client/autosign'
import { bank as bankScope } from '@injectivelabs/client/actions/bank'
import { wasm as wasmScope } from '@injectivelabs/client/actions/wasm'
import { authz as authzScope } from '@injectivelabs/client/actions/authz'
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
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { MsgDelegate } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/staking/v1beta1/tx_pb'
import {
  testnet,
  forkNetwork,
  isSigningClient,
  createBaseClient,
} from '@injectivelabs/client'
import { Query as AuthQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/query_pb'
import { MsgGrantAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { Query as AuthzQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/query_pb'
import { MsgExecuteContractCompat } from '@injectivelabs/core-proto-ts-v2/generated/injective/wasmx/v1/tx_pb'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import { Query as TxFeesQuery } from '@injectivelabs/core-proto-ts-v2/generated/injective/txfees/v1beta1/query_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import {
  MsgExec,
  MsgGrant,
  MsgRevoke,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import {
  SIGN_MODE,
  buildSignDoc,
  computeTxHash,
  hashTypedData,
  ethToInjective,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '@injectivelabs/client/encoding'
import { createGrpcWebFetch } from './testing.js'
import type { AutosignOptions } from '@injectivelabs/client/autosign'
import type { GrantAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'

const HEIGHT = 1_000n
const PRIVATE_KEY = '01'.repeat(32)
const PRIMARY_ACCOUNT_NUMBER = 7n
const SESSION_ACCOUNT_NUMBER = 8n
const PRIMARY = ethToInjective(
  await fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }).getAddress(),
)
const CONTRACT = ethToInjective(`0x${'33'.repeat(20)}`)
const RECIPIENT = ethToInjective(`0x${'11'.repeat(20)}`)
const VALIDATOR = bech32.encode(
  'injvaloper',
  bech32.toWords(new Uint8Array(20).fill(2)),
)

const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend'
const MSG_EXEC = '/cosmos.authz.v1beta1.MsgExec'
const MSG_GRANT = '/cosmos.authz.v1beta1.MsgGrant'
const MSG_REVOKE = '/cosmos.authz.v1beta1.MsgRevoke'
const MSG_DELEGATE = '/cosmos.staking.v1beta1.MsgDelegate'
const EXECUTE_COMPAT = '/injective.wasmx.v1.MsgExecuteContractCompat'
const GRANT_ALLOWANCE = '/cosmos.feegrant.v1beta1.MsgGrantAllowance'
const GENERIC_AUTHORIZATION = '/cosmos.authz.v1beta1.GenericAuthorization'

const SERVICES = [AuthQuery, AuthzQuery, TxService, TxFeesQuery, BlockService]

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

let nodes = 0

const toAccountNumber = (address: string): bigint =>
  address === PRIMARY ? PRIMARY_ACCOUNT_NUMBER : SESSION_ACCOUNT_NUMBER

const decodeTx = (txBytes: Uint8Array) => {
  const { bodyBytes, authInfoBytes, signatures } = TxRaw.fromBinary(txBytes)
  const { fee, signerInfos } = AuthInfo.fromBinary(authInfoBytes)
  const { sequence, modeInfo, publicKey } = signerInfos[0]!
  const pubKey = PubKey.fromBinary(publicKey!.value).key

  return {
    pubKey,
    sequence,
    bodyBytes,
    authInfoBytes,
    hash: computeTxHash(txBytes),
    feeGranter: fee!.granter,
    signature: signatures[0]!.slice(0, 64),
    signedBy: pubKeyToInjectiveAddress(pubKey),
    msgs: TxBody.fromBinary(bodyBytes).messages,
    signMode:
      modeInfo?.sum.oneofKind === 'single' ? modeInfo.sum.single.mode : 0,
  }
}

type DecodedTx = ReturnType<typeof decodeTx>

const toTypeUrls = (msgs: DecodedTx['msgs']): string[] =>
  msgs.map(({ typeUrl }) => typeUrl)

const toGrantedTypeUrl = ({ authorization }: GrantAuthorization): string =>
  authorization!.typeUrl === GENERIC_AUTHORIZATION
    ? GenericAuthorization.fromBinary(authorization!.value).msg
    : EXECUTE_COMPAT

const createNode = () => {
  const accepted: DecodedTx[] = []
  const allowances = new Set<string>()
  const grants = new Map<string, GrantAuthorization>()
  const endpoint = `https://slice2-${++nodes}.test`

  const countTxs = (address: string): bigint =>
    BigInt(accepted.filter(({ signedBy }) => signedBy === address).length)

  const run = ({ typeUrl, value }: DecodedTx['msgs'][number]): void => {
    switch (typeUrl) {
      case MSG_GRANT: {
        const { grant, granter, grantee } = MsgGrant.fromBinary(value)
        const entry = { ...grant!, granter, grantee }

        grants.set(`${granter} ${grantee} ${toGrantedTypeUrl(entry)}`, entry)
        break
      }
      case MSG_REVOKE: {
        const { granter, grantee, msgTypeUrl } = MsgRevoke.fromBinary(value)

        expect(grants.delete(`${granter} ${grantee} ${msgTypeUrl}`)).toBe(true)
        break
      }
      case MSG_EXEC: {
        const { msgs, grantee } = MsgExec.fromBinary(value)

        for (const msg of msgs) {
          expect([...grants.keys()]).toContain(
            `${PRIMARY} ${grantee} ${msg.typeUrl}`,
          )
        }
        break
      }
      case GRANT_ALLOWANCE: {
        const { granter, grantee } = MsgGrantAllowance.fromBinary(value)

        allowances.add(`${granter} ${grantee}`)
        break
      }
    }
  }

  const fetch = createGrpcWebFetch({
    endpoint,
    services: SERVICES,
    handlers: {
      GranterGrants: ({ granter }) => ({
        grants: [...grants.values()].filter(
          (grant) => grant.granter === granter,
        ),
      }),
      GetEipBaseFee: () => ({
        baseFee: { baseFee: `160000000${'0'.repeat(18)}` },
      }),
      GetLatestBlock: () => ({ sdkBlock: { header: { height: HEIGHT } } }),
      Simulate: () => ({ gasInfo: { gasUsed: 100_000n, gasWanted: 1n } }),
      Account: ({ address }) => ({
        account: {
          typeUrl: '/cosmos.auth.v1beta1.BaseAccount',
          value: BaseAccount.toBinary(
            BaseAccount.create({
              address,
              sequence: countTxs(address),
              accountNumber: toAccountNumber(address),
            }),
          ),
        },
      }),
      BroadcastTx: ({ txBytes }) => {
        const decoded = decodeTx(txBytes)
        const { hash, msgs, signedBy, sequence, feeGranter } = decoded

        expect(sequence).toBe(countTxs(signedBy))

        if (feeGranter) {
          expect([...allowances]).toContain(`${feeGranter} ${signedBy}`)
        }

        msgs.forEach(run)
        accepted.push(decoded)

        return { txResponse: { txhash: hash } }
      },
      GetTx: ({ hash }) => ({ txResponse: { txhash: hash, height: HEIGHT } }),
    },
  })

  return {
    grants,
    accepted,
    last: () => accepted.at(-1)!,
    options: {
      fetch,
      network: forkNetwork(testnet, {
        endpoints: { grpc: endpoint, indexer: 'https://indexer.test' },
      }),
    },
  }
}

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

const createWallet = () => {
  const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

  return { wallet, signTypedData: vi.spyOn(wallet, 'signTypedData') }
}

const isSignedDirectly = (tx: DecodedTx): boolean =>
  tx.signMode === SIGN_MODE.direct &&
  secp256k1.verify(
    tx.signature,
    computeDirectSignDigest(
      buildSignDoc({
        ...tx,
        chainId: testnet.chainId,
        accountNumber: toAccountNumber(tx.signedBy),
      }),
    ),
    tx.pubKey,
  )

const isSignedByWallet = (
  tx: DecodedTx,
  { signTypedData }: ReturnType<typeof createWallet>,
): boolean =>
  tx.signedBy === PRIMARY &&
  tx.signMode === SIGN_MODE.eip712V2 &&
  secp256k1.verify(
    tx.signature,
    hashTypedData(signTypedData.mock.lastCall![0]),
    tx.pubKey,
  )

const decodeExec = ({ msgs }: DecodedTx) => {
  expect(toTypeUrls(msgs)).toEqual([MSG_EXEC])

  return MsgExec.fromBinary(msgs[0]!.value)
}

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
