import { vi, expect } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { Query as AuthQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/query_pb'
import { MsgGrantAllowance } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/feegrant/v1beta1/tx_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { Query as AuthzQuery } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/query_pb'
import { InjectiveExchangeRPC } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_exchange_rpc_pb'
import { GenericAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import {
  TxRaw,
  TxBody,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { Query as TxFeesQuery } from '@injectivelabs/core-proto-ts-v2/generated/injective/txfees/v1beta1/query_pb'
import {
  MsgExec,
  MsgGrant,
  MsgRevoke,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/tx_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import { createGrpcWebFetch } from './testing.js'
import { fromPrivateKey } from '../signers/local.js'
import { testnet, forkNetwork } from '../types/index.js'
import {
  SIGN_MODE,
  buildSignDoc,
  computeTxHash,
  hashTypedData,
  ethToInjective,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import type { Any } from '@injectivelabs/core-proto-ts-v2/generated/google/protobuf/any_pb'
import type { GrantAuthorization } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'

export const HEIGHT = 1_000n
export const SPONSOR = ethToInjective(`0x${'99'.repeat(20)}`)
export const PRIVATE_KEY = '01'.repeat(32)
const PRIMARY_ACCOUNT_NUMBER = 7n
const SESSION_ACCOUNT_NUMBER = 8n
export const PRIMARY = ethToInjective(
  await fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' }).getAddress(),
)
export const MSG_SEND = '/cosmos.bank.v1beta1.MsgSend'
export const MSG_EXEC = '/cosmos.authz.v1beta1.MsgExec'
export const MSG_GRANT = '/cosmos.authz.v1beta1.MsgGrant'
export const MSG_REVOKE = '/cosmos.authz.v1beta1.MsgRevoke'
export const MSG_DELEGATE = '/cosmos.staking.v1beta1.MsgDelegate'
export const EXECUTE_COMPAT = '/injective.wasmx.v1.MsgExecuteContractCompat'
export const GRANT_ALLOWANCE = '/cosmos.feegrant.v1beta1.MsgGrantAllowance'
const GENERIC_AUTHORIZATION = '/cosmos.authz.v1beta1.GenericAuthorization'

const SERVICES = [
  AuthQuery,
  AuthzQuery,
  TxService,
  TxFeesQuery,
  BlockService,
  InjectiveExchangeRPC,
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
    signatures,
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

export const toTypeUrls = (msgs: readonly Any[]): string[] =>
  msgs.map(({ typeUrl }) => typeUrl)

const toGrantedTypeUrl = ({ authorization }: GrantAuthorization): string =>
  authorization!.typeUrl === GENERIC_AUTHORIZATION
    ? GenericAuthorization.fromBinary(authorization!.value).msg
    : EXECUTE_COMPAT

export const createNode = () => {
  const calls: string[] = []
  const accepted: DecodedTx[] = []
  const allowances = new Set<string>()
  const grants = new Map<string, GrantAuthorization>()
  const endpoint = `https://node-${++nodes}.test`
  let rejectsSequence = false

  const countTxs = (address: string): bigint =>
    BigInt(accepted.filter(({ signedBy }) => signedBy === address).length)

  const run = ({ typeUrl, value }: Any): void => {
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
    onCall: (method) => calls.push(method),
    handlers: {
      PrepareTxPrerequisites: ({ address }) => {
        allowances.add(`${SPONSOR} ${address}`)

        return {
          schemaVersion: '1',
          account: {
            address,
            sequence: String(countTxs(address)),
            accountNumber: String(toAccountNumber(address)),
          },
          transactionContext: { block: { height: String(HEIGHT) } },
          feeGrant: {
            revision: 'a',
            granterAddress: SPONSOR,
            granteeAddress: address,
            expiresAtMs: String(Date.now() + 3_600_000),
            allowedMessages: [MSG_EXEC, EXECUTE_COMPAT],
          },
        }
      },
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

        if (rejectsSequence) {
          rejectsSequence = false

          return {
            txResponse: {
              code: 32,
              txhash: hash,
              codespace: 'sdk',
              rawLog: `account sequence mismatch, expected ${sequence}, got ${sequence}`,
            },
          }
        }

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
    fetch,
    calls,
    grants,
    accepted,
    endpoint,
    last: () => accepted.at(-1)!,
    /** Rejects the sequence of the next transaction once, though it is right. */
    rejectNextSequence: () => {
      rejectsSequence = true
    },
    options: {
      fetch,
      network: forkNetwork(testnet, {
        endpoints: {
          grpc: endpoint,
          web3Gateway: endpoint,
          indexer: 'https://indexer.test',
        },
      }),
    },
  }
}

export const createWallet = () => {
  const wallet = fromPrivateKey(PRIVATE_KEY, { mode: 'eip712' })

  return { wallet, signTypedData: vi.spyOn(wallet, 'signTypedData') }
}

export const isSignedDirectly = (tx: DecodedTx): boolean =>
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

export const isSignedByWallet = (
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

export const decodeExec = ({ msgs }: DecodedTx) => {
  expect(toTypeUrls(msgs)).toEqual([MSG_EXEC])

  return MsgExec.fromBinary(msgs[0]!.value)
}
