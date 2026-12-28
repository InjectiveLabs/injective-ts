import { ServiceType } from '@protobuf-ts/runtime-rpc'
import { LongType, ScalarType, MessageType } from '@protobuf-ts/runtime'
import { callUnary } from './call-unary.js'
import type {
  UnaryCall,
  RpcOptions,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'

type BlockHeader = { readonly height: bigint }

type Block = { readonly header?: BlockHeader }

type LatestBlock = {
  /** Deprecated, but all that older nodes answer with. */
  readonly block?: Block
  readonly sdkBlock?: Block
}

type NoInput = Record<never, never>

export type LatestBlockServiceClient = {
  getLatestBlock(options?: RpcOptions): UnaryCall<NoInput, LatestBlock>
}

// `cometbft.types.v1` has the same fields.
const Header = /* @__PURE__ */ new MessageType<BlockHeader>(
  'cosmos.base.tendermint.v1beta1.Header',
  [
    {
      no: 3,
      name: 'height',
      kind: 'scalar',
      T: ScalarType.INT64,
      L: LongType.BIGINT,
    },
  ],
)

const SdkBlock = /* @__PURE__ */ new MessageType<Block>(
  'cosmos.base.tendermint.v1beta1.Block',
  [{ no: 1, name: 'header', kind: 'message', T: () => Header }],
)

const GetLatestBlockRequest = /* @__PURE__ */ new MessageType<NoInput>(
  'cosmos.base.tendermint.v1beta1.GetLatestBlockRequest',
  [],
)

const GetLatestBlockResponse = /* @__PURE__ */ new MessageType<LatestBlock>(
  'cosmos.base.tendermint.v1beta1.GetLatestBlockResponse',
  [
    { no: 2, name: 'block', kind: 'message', T: () => SdkBlock },
    { no: 3, name: 'sdk_block', kind: 'message', T: () => SdkBlock },
  ],
)

export const LatestBlockService = /* @__PURE__ */ new ServiceType(
  'cosmos.base.tendermint.v1beta1.Service',
  [
    {
      name: 'GetLatestBlock',
      I: GetLatestBlockRequest,
      O: GetLatestBlockResponse,
    },
  ],
)

export const createLatestBlockServiceClient = (
  transport: RpcTransport,
): LatestBlockServiceClient => ({
  getLatestBlock: (options) =>
    callUnary(
      transport,
      { service: LatestBlockService, index: 0 },
      {},
      options,
    ),
})
