import assert from 'node:assert/strict'
import { UnaryCall } from '@protobuf-ts/runtime-rpc'
import { fromPrivateKey } from '@injectivelabs/client/local'
import { computeTxHash } from '@injectivelabs/client/encoding'
import { send, sendPrepared } from '@injectivelabs/client/actions/tx'
import { tx, authz, signer as signerScope } from '@injectivelabs/client/actions'
import {
  encodeProtoMsg,
  defineExtension,
} from '@injectivelabs/client/extension'
import {
  createClient,
  createBaseClient,
  createLazySigner,
} from '@injectivelabs/client'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import {
  TxRaw,
  TxBody,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { MsgCreateDenom } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/tx_pb'
import { QueryClient } from '@injectivelabs/core-proto-ts-v2/generated/injective/tokenfactory/v1beta1/query_pb.client'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type {
  TxReceipt,
  RequestOptions,
  TxRecoveryEvent,
  IncludedTxOptions,
  CosmosDirectSigner,
} from '@injectivelabs/client'

const tokenFactory = () =>
  defineExtension({
    name: 'tokenFactory',
    state: () => new Map<string, readonly string[]>(),
    read: (context) => ({
      knownDenoms: (creator: string) => context.state.get(creator) ?? [],
      fetchDenoms: async (creator: string, options?: RequestOptions) => {
        const { denoms } = await context.query(
          QueryClient,
          (service, call) => service.denomsFromCreator({ creator }, call),
          options,
        )

        context.state.set(creator, denoms)

        return denoms
      },
    }),
    write: (context) => ({
      createDenom: async (subdenom: string, options?: IncludedTxOptions) =>
        send(
          context,
          encodeProtoMsg({
            type: MsgCreateDenom,
            aminoType: 'injective/tokenfactory/create-denom',
            message: { subdenom, sender: await context.getAddress() },
          }),
          options,
        ),
    }),
  })

const signer = fromPrivateKey('01'.repeat(32))
const { address } = await signer.getAccount()
const DENOM = `factory/${address}/gold`

const sent: Uint8Array[] = []

const ANSWERS: Record<string, (request: any) => object> = {
  DenomsFromCreator: () => ({ denoms: [DENOM] }),
  Account: () => ({
    account: {
      typeUrl: '/cosmos.auth.v1beta1.BaseAccount',
      value: BaseAccount.toBinary({
        address,
        sequence: 5n,
        accountNumber: 7n,
      }),
    },
  }),
  BroadcastTx: ({ txBytes }) => {
    sent.push(txBytes)

    return { txResponse: { code: 0, txhash: computeTxHash(txBytes) } }
  },
  GranterGrants: () => ({ grants: [] }),
  GetTx: ({ hash }) => ({ txResponse: { code: 0, height: 42n, txhash: hash } }),
}

const unsupported = () => {
  throw new Error('Only unary calls are expected')
}

const grpc: RpcTransport = {
  duplex: unsupported,
  serverStreaming: unsupported,
  clientStreaming: unsupported,
  mergeOptions: (options) => ({ ...options }),
  unary: (method, input, options) => {
    const answer = ANSWERS[method.name]

    assert(answer, `Unexpected call: ${method.name}`)

    return new UnaryCall(
      method,
      options.meta ?? {},
      input,
      Promise.resolve({}),
      Promise.resolve(method.O.create(answer(input) as any)),
      Promise.resolve({ code: 'OK', detail: '' }),
      Promise.resolve({}),
    )
  },
}

const readOnly = createClient({ transports: { grpc } }).extend(tokenFactory())

assert.deepEqual(await readOnly.tokenFactory.fetchDenoms(address), [DENOM])
// @ts-expect-error: a client without a signer has no writes
assert.equal(readOnly.tokenFactory.createDenom, undefined)

const client = readOnly.withSigner(signer)

assert.deepEqual(client.tokenFactory.knownDenoms(address), [DENOM])

const { height, txHash }: TxReceipt = await client.tokenFactory.createDenom(
  'silver',
  {
    timeoutHeight: 50n,
    gas: { limit: 200_000n, price: 1n },
  },
)
const [msg] = TxBody.fromBinary(TxRaw.fromBinary(sent[0]!).bodyBytes).messages

assert.equal(height, 42n)
assert.equal(txHash, computeTxHash(sent[0]!))
assert.equal(msg?.typeUrl, '/injective.tokenfactory.v1beta1.MsgCreateDenom')
assert.equal(MsgCreateDenom.fromBinary(msg.value).sender, address)

assert.equal(await client.signer.getAddress(), address)
assert.equal((await client.tx.fetchAccount({ address })).sequence, 5n)

const base = createBaseClient({ signer, transports: { grpc } })
  .extend(tx())
  .extend(authz())
  .extend(signerScope())
const grants = await base.authz
  .listGranterGrants({ granter: address })
  .firstPage()
const grant = await base.authz.prepareGrant({
  grantee: `0x${'11'.repeat(20)}`,
  authorization: { type: 'generic', msgTypeUrl: msg.typeUrl },
})

assert.deepEqual(grants.items, [])
assert.equal(grant.typeUrl, '/cosmos.authz.v1beta1.MsgGrant')
assert.equal(await base.signer.getAddress(), address)
assert.equal((await base.tx.fetchAccount({ address })).accountNumber, 7n)

const prepared: TxReceipt = await sendPrepared(base, {
  accountNumber: 7n,
  txBytes: TxRaw.toBinary({ ...TxRaw.fromBinary(sent[0]!), signatures: [] }),
})

assert.deepEqual(sent[1], sent[0])
assert.equal(prepared.txHash, txHash)

const { BroadcastTx } = ANSWERS
const recoveries: TxRecoveryEvent[] = []

ANSWERS.BroadcastTx = () => {
  ANSWERS.BroadcastTx = BroadcastTx!

  return {
    txResponse: {
      code: 32,
      codespace: 'sdk',
      rawLog: 'account sequence mismatch, expected 9, got 6',
    },
  }
}

await createBaseClient({
  signer,
  transports: { grpc },
  onTxRecovery: (event) => recoveries.push(event),
})
  .extend(tx())
  .tx.send(grant, { timeoutHeight: 50n, gas: { limit: 200_000n, price: 1n } })

const [recovery] = recoveries

assert.equal(recoveries.length, 1)
assert(recovery?.type === 'sequenceResync')
assert.equal(recovery.address, address)
assert.equal(recovery.expectedSequence, 9n)

let resolved = 0

const lazySigner: CosmosDirectSigner = createLazySigner({
  address,
  type: 'cosmos-direct',
  resolve: async () => {
    resolved += 1

    return signer
  },
})
const lazy = createClient({ signer: lazySigner, transports: { grpc } })

assert.equal(await lazy.signer.getAddress(), address)
assert.equal(resolved, 0)

await lazy.tx.send(grant, {
  timeoutHeight: 50n,
  gas: { limit: 200_000n, price: 1n },
})

assert(resolved > 0)
