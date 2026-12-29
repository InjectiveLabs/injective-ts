import { RpcError, UnaryCall } from '@protobuf-ts/runtime-rpc'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import {
  TxRaw,
  TxBody,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { Service as TxService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { Service as BlockService } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/tendermint/v1beta1/query_pb'
import { fromPrivateKey } from '../signers/local.js'
import { testnet, CLIENT_INTERNAL } from '../types/index.js'
import { createBaseClient } from '../client/createBaseClient.js'
import { computeTxHash, BASE_ACCOUNT_TYPE_URL } from '../encoding/tx.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type {
  Signer,
  ClientInternals,
  SigningClientContext,
} from '../types/index.js'

export type RpcHandler = (request: any) => object | Promise<object>

export type RecordedCall = { readonly method: string; readonly request: any }

export const GAS_USED = 100_000n
export const BLOCK_HEIGHT = 42n
export const ACCOUNT_NUMBER = 7n

export const FIXED_TX = {
  timeoutHeight: 50n,
  gas: { limit: 200_000n, price: 1n },
}

export const signer = fromPrivateKey(new Uint8Array(32).fill(1))

const unsupported = (): never => {
  throw new Error('Not supported by the fake transport')
}

const createTransport = (
  handlers: Record<string, RpcHandler>,
  calls: RecordedCall[],
): RpcTransport => ({
  mergeOptions: (options) => ({ ...options }),
  unary: (method, input, options) => {
    const { I, O } =
      [TxService, BlockService]
        .find(({ typeName }) => typeName === method.service.typeName)
        ?.methods.find(({ name }) => name === method.name) ?? method

    const answer = async () => {
      const request = I.fromBinary(method.I.toBinary(input))
      const handler = handlers[method.name]

      calls.push({ method: method.name, request })

      if (!handler) {
        throw new RpcError(`Unexpected call: ${method.name}`, 'UNIMPLEMENTED')
      }

      return method.O.fromBinary(O.toBinary(O.create(await handler(request))))
    }

    return new UnaryCall(
      method,
      options.meta ?? {},
      input,
      Promise.resolve({}),
      answer(),
      Promise.resolve({ code: 'OK', detail: '' }),
      Promise.resolve({}),
    )
  },
  duplex: unsupported,
  serverStreaming: unsupported,
  clientStreaming: unsupported,
})

export const createTestChain = (handlers: Record<string, RpcHandler> = {}) => {
  const calls: RecordedCall[] = []
  const accepted: { readonly hash: string; readonly body: TxBody }[] = []

  const grpc = createTransport(
    {
      Account: ({ address }) => ({
        account: {
          typeUrl: BASE_ACCOUNT_TYPE_URL,
          value: BaseAccount.toBinary(
            BaseAccount.create({
              address,
              accountNumber: ACCOUNT_NUMBER,
              sequence: BigInt(accepted.length),
            }),
          ),
        },
      }),
      Simulate: () => ({ gasInfo: { gasUsed: GAS_USED, gasWanted: 1n } }),
      BroadcastTx: ({ txBytes }) => {
        const hash = computeTxHash(txBytes)
        const { bodyBytes } = TxRaw.fromBinary(txBytes)

        accepted.push({ hash, body: TxBody.fromBinary(bodyBytes) })

        return { txResponse: { txhash: hash } }
      },
      GetTx: ({ hash }) => {
        if (!accepted.some((tx) => tx.hash === hash)) {
          throw new RpcError(`tx not found: ${hash}`, 'NOT_FOUND')
        }

        return { txResponse: { txhash: hash, height: BLOCK_HEIGHT } }
      },
      ...handlers,
    },
    calls,
  )

  const internals: ClientInternals = {
    network: testnet,
    feeMode: { type: 'direct' },
    transports: { grpc, indexer: grpc },
  }

  const client = createBaseClient({
    network: testnet,
    transports: { grpc, indexer: grpc },
  })

  return {
    calls,
    client,
    accepted,
    signingClient: client.withSigner(signer),
    reader: { [CLIENT_INTERNAL]: internals },
    connect: (attached: Signer = signer): SigningClientContext => ({
      [CLIENT_INTERNAL]: { ...internals, signer: attached },
    }),
    methods: () => calls.map(({ method }) => method),
  }
}

export const catchError = async (run: () => unknown): Promise<unknown> => {
  try {
    await run()
  } catch (error) {
    return error
  }

  throw new Error('Expected an error')
}
