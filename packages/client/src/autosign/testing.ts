import { secp256k1 } from '@noble/curves/secp256k1'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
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
import { isGrantFor, toMsgTypeUrl } from './grants.js'
import { prepareGrant } from '../actions/authz/index.js'
import { normalizeAddress } from '../encoding/address.js'
import { testnet, CLIENT_INTERNAL } from '../types/index.js'
import { toAuthzGrant } from '../actions/authz/decodeAuthorization.js'
import { ACCOUNT_NUMBER, createTestChain } from '../actions/testing.js'
import {
  buildSignDoc,
  computeDirectSignDigest,
  pubKeyToInjectiveAddress,
} from '../encoding/index.js'
import type { Grant } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/authz/v1beta1/authz_pb'
import type { RpcHandler } from '../actions/testing.js'
import type { AuthorizationInput } from '../actions/authz/index.js'

type RawGrant = Grant & {
  readonly granter: string
  readonly grantee: string
}

export type GrantSeed = {
  readonly granter: string
  readonly grantee: string
  readonly authorization: AuthorizationInput
  readonly expiration?: Date
}

const MSG_EXEC = '/cosmos.authz.v1beta1.MsgExec'
const MSG_GRANT = '/cosmos.authz.v1beta1.MsgGrant'
const MSG_REVOKE = '/cosmos.authz.v1beta1.MsgRevoke'

const encodeSeed = async (seed: GrantSeed): Promise<RawGrant> => {
  const { value } = await prepareGrant(createTestChain().reader, seed)
  const { grant, granter, grantee } = MsgGrant.fromBinary(value)

  return { ...grant!, granter, grantee }
}

const decodeTx = (txBytes: Uint8Array) => {
  const { bodyBytes, signatures, authInfoBytes } = TxRaw.fromBinary(txBytes)
  const { fee, signerInfos } = AuthInfo.fromBinary(authInfoBytes)
  const { key } = PubKey.fromBinary(signerInfos[0]!.publicKey!.value)
  const digest = computeDirectSignDigest(
    buildSignDoc({
      bodyBytes,
      authInfoBytes,
      chainId: testnet.chainId,
      accountNumber: ACCOUNT_NUMBER,
    }),
  )

  return {
    fee,
    signedBy: pubKeyToInjectiveAddress(key),
    msgs: TxBody.fromBinary(bodyBytes).messages,
    isDirectSignature: secp256k1.verify(
      signatures[0]!.slice(0, 64),
      digest,
      key,
    ),
  }
}

export const createAuthzChain = ({
  pageSize = 100,
  handlers = {},
}: {
  readonly pageSize?: number
  readonly handlers?: Record<string, RpcHandler>
} = {}) => {
  let grants: RawGrant[] = []
  const sent: ReturnType<typeof decodeTx>[] = []

  const remove = (
    granter: string,
    grantee: string,
    msgTypeUrl: string,
  ): void => {
    grants = grants.filter(
      (grant) =>
        grant.granter !== granter ||
        grant.grantee !== grantee ||
        !isGrantFor(toAuthzGrant(grant), msgTypeUrl),
    )
  }
  const add = (grant: RawGrant): void => {
    const { authorization } = toAuthzGrant(grant)

    if (authorization.type !== 'unknown') {
      remove(grant.granter, grant.grantee, toMsgTypeUrl(authorization))
    }

    grants.push(grant)
  }

  const chain = createTestChain({
    GranterGrants: ({ granter, pagination }) => {
      const start = pagination?.key.length ? pagination.key[0] : 0
      const owned = grants.filter((grant) => grant.granter === granter)
      const end = start + pageSize

      return {
        grants: owned.slice(start, end),
        pagination: {
          nextKey: new Uint8Array(end < owned.length ? [end] : []),
        },
      }
    },
    ...handlers,
  })
  const { grpc: transport } = chain.reader[CLIENT_INTERNAL].transports

  return {
    ...chain,
    sent,
    seed: async (...seeds: GrantSeed[]) => {
      for (const seed of seeds) {
        add(await encodeSeed(seed))
      }
    },
    live: () => grants.map(toAuthzGrant),
    countGrantReads: () =>
      chain.methods().filter((method) => method === 'GranterGrants').length,
    transports: {
      grpc: {
        ...transport,
        unary: (method, input, options) => {
          if (method.name === 'BroadcastTx') {
            const tx = decodeTx((input as { txBytes: Uint8Array }).txBytes)

            sent.push(tx)

            for (const { typeUrl, value } of tx.msgs) {
              if (typeUrl === MSG_GRANT) {
                const msg = MsgGrant.fromBinary(value)

                add({ ...msg.grant!, ...msg })
              }

              if (typeUrl === MSG_REVOKE) {
                const msg = MsgRevoke.fromBinary(value)

                remove(msg.granter, msg.grantee, msg.msgTypeUrl)
              }
            }
          }

          return transport.unary(method, input, options)
        },
      } as typeof transport,
    },
  }
}

export const decodeExec = (tx: ReturnType<typeof decodeTx> | undefined) => {
  const [msg, ...others] = tx?.msgs ?? []

  if (msg?.typeUrl !== MSG_EXEC || others.length > 0) {
    throw new Error('Expected one MsgExec')
  }

  const { msgs, grantee } = MsgExec.fromBinary(msg.value)

  return { msgs, grantee: normalizeAddress(grantee) }
}

type FakeStore = {
  readonly keyPath: string
  readonly records: Map<string, Record<string, unknown>>
}

type FakeDatabase = {
  readonly version: number
  readonly stores: Map<string, FakeStore>
}

const createRequest = () =>
  ({
    result: undefined,
    error: null,
    onerror: null,
    onsuccess: null,
    onupgradeneeded: null,
  }) as any

const openTransaction = (stores: Map<string, FakeStore>, mode: string) => {
  const transaction: any = {
    error: null,
    oncomplete: null,
    onerror: null,
    onabort: null,
  }
  const pending: (() => void)[] = []

  const run = (operate: () => unknown) => {
    const request = createRequest()

    pending.push(() => {
      request.result = operate()
      request.onsuccess?.()
    })

    return request
  }

  transaction.objectStore = (name: string) => {
    const { keyPath, records } = stores.get(name)!
    const write = (operate: () => unknown) => {
      if (mode !== 'readwrite') {
        throw new DOMException('The transaction is read-only', 'ReadOnlyError')
      }

      return run(operate)
    }

    return {
      get: (key: string) => run(() => structuredClone(records.get(key))),
      put: (record: Record<string, unknown>) => {
        const clone = structuredClone(record)

        return write(() => {
          records.set(String(clone[keyPath]), clone)
        })
      },
      delete: (key: string) =>
        write(() => {
          records.delete(key)
        }),
      clear: () => write(() => records.clear()),
    }
  }

  setTimeout(() => {
    pending.forEach((operate) => operate())
    transaction.oncomplete?.()
  })

  return transaction
}

export const createFakeIndexedDb = () => {
  const databases = new Map<string, FakeDatabase>()

  const factory = {
    open: (name: string, version: number) => {
      const request = createRequest()

      setTimeout(() => {
        const existing = databases.get(name)
        const database = existing ?? { version, stores: new Map() }

        databases.set(name, database)
        request.result = {
          close: () => undefined,
          objectStoreNames: {
            contains: (store: string) => database.stores.has(store),
          },
          createObjectStore: (store: string, { keyPath }: any) => {
            database.stores.set(store, { keyPath, records: new Map() })
          },
          transaction: (_store: string, mode: string) =>
            openTransaction(database.stores, mode),
        }

        if (!existing) {
          request.onupgradeneeded?.()
        }

        request.onsuccess?.()
      })

      return request
    },
  } as unknown as IDBFactory

  return { factory, databases }
}
