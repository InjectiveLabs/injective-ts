import { ServiceType } from '@protobuf-ts/runtime-rpc'
import {
  LongType,
  RepeatType,
  ScalarType,
  MessageType,
} from '@protobuf-ts/runtime'
import { callUnary } from './call-unary.js'
import type {
  UnaryCall,
  RpcOptions,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'
import type { TxEvent, TxEventAttribute } from '../types/index.js'

export type TxServiceResponse = {
  readonly height: bigint
  readonly txhash: string
  readonly codespace: string
  readonly code: number
  readonly rawLog: string
  readonly gasWanted: bigint
  readonly gasUsed: bigint
  readonly timestamp: string
  readonly events: readonly TxEvent[]
}

export type TxServiceGasInfo = {
  readonly gasWanted: bigint
  readonly gasUsed: bigint
}

type TxBytes = { readonly txBytes: Uint8Array }

type BroadcastRequest = TxBytes & { readonly mode: number }

type TxResult = { readonly txResponse?: TxServiceResponse }

type SimulateResult = { readonly gasInfo?: TxServiceGasInfo }

type TxHash = { readonly hash: string }

export type MinimalTxServiceClient = {
  simulate(
    input: TxBytes,
    options?: RpcOptions,
  ): UnaryCall<TxBytes, SimulateResult>
  getTx(input: TxHash, options?: RpcOptions): UnaryCall<TxHash, TxResult>
  broadcastTx(
    input: BroadcastRequest,
    options?: RpcOptions,
  ): UnaryCall<BroadcastRequest, TxResult>
}

const EventAttribute = /* @__PURE__ */ new MessageType<TxEventAttribute>(
  'cometbft.abci.v1.EventAttribute',
  [
    { no: 1, name: 'key', kind: 'scalar', T: ScalarType.STRING },
    { no: 2, name: 'value', kind: 'scalar', T: ScalarType.STRING },
  ],
)

const Event = /* @__PURE__ */ new MessageType<TxEvent>(
  'cometbft.abci.v1.Event',
  [
    { no: 1, name: 'type', kind: 'scalar', T: ScalarType.STRING },
    {
      no: 2,
      name: 'attributes',
      kind: 'message',
      repeat: RepeatType.UNPACKED,
      T: () => EventAttribute,
    },
  ],
)

const TxResponse = /* @__PURE__ */ new MessageType<TxServiceResponse>(
  'cosmos.base.abci.v1beta1.TxResponse',
  [
    {
      no: 1,
      name: 'height',
      kind: 'scalar',
      T: ScalarType.INT64,
      L: LongType.BIGINT,
    },
    { no: 2, name: 'txhash', kind: 'scalar', T: ScalarType.STRING },
    { no: 3, name: 'codespace', kind: 'scalar', T: ScalarType.STRING },
    { no: 4, name: 'code', kind: 'scalar', T: ScalarType.UINT32 },
    { no: 6, name: 'raw_log', kind: 'scalar', T: ScalarType.STRING },
    {
      no: 9,
      name: 'gas_wanted',
      kind: 'scalar',
      T: ScalarType.INT64,
      L: LongType.BIGINT,
    },
    {
      no: 10,
      name: 'gas_used',
      kind: 'scalar',
      T: ScalarType.INT64,
      L: LongType.BIGINT,
    },
    { no: 12, name: 'timestamp', kind: 'scalar', T: ScalarType.STRING },
    {
      no: 13,
      name: 'events',
      kind: 'message',
      repeat: RepeatType.UNPACKED,
      T: () => Event,
    },
  ],
)

const GasInfo = /* @__PURE__ */ new MessageType<TxServiceGasInfo>(
  'cosmos.base.abci.v1beta1.GasInfo',
  [
    {
      no: 1,
      name: 'gas_wanted',
      kind: 'scalar',
      T: ScalarType.UINT64,
      L: LongType.BIGINT,
    },
    {
      no: 2,
      name: 'gas_used',
      kind: 'scalar',
      T: ScalarType.UINT64,
      L: LongType.BIGINT,
    },
  ],
)

const SimulateRequest = /* @__PURE__ */ new MessageType<TxBytes>(
  'cosmos.tx.v1beta1.SimulateRequest',
  [{ no: 2, name: 'tx_bytes', kind: 'scalar', T: ScalarType.BYTES }],
)

const SimulateResponse = /* @__PURE__ */ new MessageType<SimulateResult>(
  'cosmos.tx.v1beta1.SimulateResponse',
  [{ no: 1, name: 'gas_info', kind: 'message', T: () => GasInfo }],
)

const GetTxRequest = /* @__PURE__ */ new MessageType<TxHash>(
  'cosmos.tx.v1beta1.GetTxRequest',
  [{ no: 1, name: 'hash', kind: 'scalar', T: ScalarType.STRING }],
)

const GetTxResponse = /* @__PURE__ */ new MessageType<TxResult>(
  'cosmos.tx.v1beta1.GetTxResponse',
  [{ no: 2, name: 'tx_response', kind: 'message', T: () => TxResponse }],
)

const BroadcastTxRequest = /* @__PURE__ */ new MessageType<BroadcastRequest>(
  'cosmos.tx.v1beta1.BroadcastTxRequest',
  [
    { no: 1, name: 'tx_bytes', kind: 'scalar', T: ScalarType.BYTES },
    // An enum, which has the encoding of an `int32`.
    { no: 2, name: 'mode', kind: 'scalar', T: ScalarType.INT32 },
  ],
)

const BroadcastTxResponse = /* @__PURE__ */ new MessageType<TxResult>(
  'cosmos.tx.v1beta1.BroadcastTxResponse',
  [{ no: 1, name: 'tx_response', kind: 'message', T: () => TxResponse }],
)

export const MinimalTxService = /* @__PURE__ */ new ServiceType(
  'cosmos.tx.v1beta1.Service',
  [
    { name: 'Simulate', I: SimulateRequest, O: SimulateResponse },
    { name: 'GetTx', I: GetTxRequest, O: GetTxResponse },
    { name: 'BroadcastTx', I: BroadcastTxRequest, O: BroadcastTxResponse },
  ],
)

export const createMinimalTxServiceClient = (
  transport: RpcTransport,
): MinimalTxServiceClient => ({
  simulate: (input, options) =>
    callUnary(
      transport,
      { service: MinimalTxService, index: 0 },
      input,
      options,
    ),
  getTx: (input, options) =>
    callUnary(
      transport,
      { service: MinimalTxService, index: 1 },
      input,
      options,
    ),
  broadcastTx: (input, options) =>
    callUnary(
      transport,
      { service: MinimalTxService, index: 2 },
      input,
      options,
    ),
})
