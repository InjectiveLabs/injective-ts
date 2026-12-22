const CORE_TAG = 'v1.21.0'
const ABACUS_TAG = 'v0.2.75'

export const PACKAGES = [
  {
    npmName: '@injectivelabs/core-proto-ts-v2',
    dir: 'core',
    sources: [
      {
        repo: 'InjectiveLabs/injective-core',
        tag: CORE_TAG,
        kind: 'tree',
        from: 'proto/injective',
        to: 'injective',
      },
      {
        repo: 'InjectiveLabs/cosmos-sdk',
        tag: 'v0.50.15-inj.4',
        kind: 'buf',
        go: { module: 'github.com/cosmos/cosmos-sdk' },
      },
      {
        repo: 'InjectiveLabs/wasmd',
        tag: 'v0.54.12-inj.1',
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/CosmWasm/wasmd' },
      },
      {
        repo: 'InjectiveLabs/ibc-go',
        tag: 'v8.7.0-inj.5',
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/ibc-go/v8' },
      },
      {
        repo: 'InjectiveLabs/gogoproto',
        tag: 'v1.7.2-inj.2',
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/gogoproto' },
      },
      {
        repo: 'InjectiveLabs/cometbft',
        tag: 'v1.0.1-inj.11',
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cometbft/cometbft' },
      },
      {
        repo: 'cosmos/ics23',
        tag: 'go/v0.11.0',
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/ics23/go' },
      },
      {
        repo: 'InjectiveLabs/ibc-apps',
        tag: 'middleware/packet-forward-middleware/v8.2.0-inj.5',
        kind: 'buf',
        excludeImports: true,
        bufPath: 'middleware/packet-forward-middleware/proto/packetforward/v1',
        go: {
          module:
            'github.com/cosmos/ibc-apps/middleware/packet-forward-middleware/v8',
        },
      },
      {
        // Compatibility: 1.21.0 shipped descriptor_pb from protobuf v36 (FeatureSet.ProtoLimitsFeature);
        // the sources above carry an older copy. v36.2 reproduces 1.21.0's file byte for byte.
        repo: 'protocolbuffers/protobuf',
        tag: 'v36.2',
        kind: 'file',
        from: 'src/google/protobuf/descriptor.proto',
        to: 'google/protobuf/descriptor.proto',
      },
    ],
    // Compatibility surface: the 27 tendermint/* modules 1.21.0 published (from upstream cometbft
    // main, which the old pipeline exported). The fork has none of them, so they are generated in a
    // separate protoc run from this pinned commit, never mixed with the fork's inputs. proto/tendermint
    // last changed on main at this commit; it reproduces 1.21.0's files byte for byte.
    legacy: {
      repo: 'cometbft/cometbft',
      commit: '1c55dd4f0f98a9542d9fc11335b73f2c1fed1e2a',
      from: 'proto/tendermint',
      to: 'tendermint',
    },
    markers: [
      'cosmos/bank/v1beta1/tx_pb',
      'cosmos/tx/v1beta1/tx_pb',
      'injective/exchange/v2/tx_pb',
      'cometbft/crypto/v1/keys_pb',
      // Only in the InjectiveLabs cometbft fork (upstream v1.0.1 has mempool/v1 only).
      'cometbft/mempool/v2/types_pb',
      'ibc/core/client/v1/client_pb',
      'cosmwasm/wasm/v1/tx_pb',
      'packetforward/v1/genesis_pb',
    ],
  },
  {
    npmName: '@injectivelabs/indexer-proto-ts-v2',
    dir: 'indexer',
    sources: [
      {
        repo: 'InjectiveLabs/injective-indexer',
        // The tag 1.21.4 was built from. sdk-ts pins 1.21.5, which the old scripts published from
        // dev commit a624c1436b (no tag), so verify refuses an indexer publish from this tag
        // (1.21.5's fields would be dropped). Move this to the first tag that contains a624c1436b.
        tag: 'v1.21.69',
        kind: 'flat',
        dirs: ['api/gen/grpc'],
      },
    ],
    markers: [
      'injective_spot_exchange_rpc_pb',
      'injective_accounts_rpc_pb',
      'injective_portfolio_rpc_pb',
    ],
  },
  {
    npmName: '@injectivelabs/mito-proto-ts-v2',
    dir: 'mito',
    sources: [
      {
        repo: 'MitoFinance/mito-indexer',
        tag: 'v1.20.4',
        kind: 'flat',
        dirs: ['api/gen/grpc/mito_api/pb'],
      },
    ],
    markers: ['goadesign_goagen_mito_api_pb'],
  },
  {
    npmName: '@injectivelabs/olp-proto-ts-v2',
    dir: 'olp',
    sources: [
      {
        repo: 'InjectiveLabs/injective-dmm-be',
        tag: 'v2.23.37',
        kind: 'flat',
        // The two services the published package carries (the volatility one is a public subpath).
        dirs: [
          'api/gen/olp/gen/grpc/injective_dmm_v2/pb',
          'api/gen/volatility/gen/grpc/injective_volatility_rpc/pb',
        ],
      },
    ],
    markers: [
      'goagen_olp_injective_dmm_v2_pb',
      'goagen_volatility_injective_volatility_rpc_pb',
    ],
  },
  {
    npmName: '@injectivelabs/abacus-proto-ts-v2',
    dir: 'abacus',
    sources: [
      {
        repo: 'InjectiveLabs/injective-abacus',
        tag: ABACUS_TAG,
        kind: 'flat',
        dirs: ['api/gen/grpc/points_svc/pb'],
      },
      {
        kind: 'stub',
        from: 'danielvladco/protobuf/graphql.proto',
        to: 'danielvladco/protobuf/graphql.proto',
      },
    ],
    markers: ['points_svc_pb'],
    forbidden: ['injective_tc_abacus_rpc_pb'],
  },
  {
    npmName: '@injectivelabs/tc-abacus-proto-ts-v2',
    dir: 'tcAbacus',
    sources: [
      {
        repo: 'InjectiveLabs/injective-abacus',
        tag: ABACUS_TAG,
        kind: 'flat',
        dirs: ['api/gen_tc/gen/grpc/injective_tc_abacus_rpc/pb'],
      },
      {
        kind: 'stub',
        from: 'danielvladco/protobuf/graphql.proto',
        to: 'danielvladco/protobuf/graphql.proto',
      },
    ],
    markers: ['injective_tc_abacus_rpc_pb'],
    forbidden: ['points_svc_pb'],
  },
  {
    npmName: '@injectivelabs/platform-services-proto-ts-v2',
    dir: 'platform-services',
    sources: [
      {
        repo: 'InjectiveLabs/platform-services',
        tag: 'v1.0.63',
        kind: 'flat',
        dirs: ['api/gen/grpc'],
      },
    ],
    markers: [
      'goagen_api_portfolio_service_pb',
      'goagen_api_prices_service_pb',
    ],
  },
  {
    npmName: '@injectivelabs/ws-price-oracle-proto-ts-v2',
    dir: 'ws-price-oracle',
    sources: [
      {
        repo: 'InjectiveLabs/injective-ws-price-oracle',
        tag: 'v1.7.16',
        kind: 'flat',
        dirs: ['api/gen/grpc/oracle/pb'],
      },
    ],
    markers: ['goagen_api_oracle_pb'],
  },
]

export function findPackage(name) {
  const hit = PACKAGES.find((p) => p.dir === name || p.npmName === name)

  if (!hit) {
    throw new Error(
      `unknown proto package "${name}" (known: ${PACKAGES.map((p) => p.dir).join(', ')})`,
    )
  }

  return hit
}

export function packagesFromArgs(args) {
  const names = args.filter((a) => !a.startsWith('--'))

  if (args.includes('--all')) {
    return PACKAGES
  }

  if (!names.length) {
    throw new Error('usage: <pkg|--all>')
  }

  return names.map(findPackage)
}
