// Where each proto package's protos come from. Sections 1 and 2 are what you edit; section 3 only
// changes when a repo moves its protos or a package is added. After a change, run
// `pnpm protos:generate <pkg>` (see README.md).

// 1. Core: update on a chain upgrade.
// Set the new injective-core release tag. The cosmos-sdk, wasmd, ibc-go, gogoproto, cometbft,
// ics23 and packet-forward-middleware repos and tags come from that release's go.mod (its replace
// line, else its require line); generate prints each one as it clones it.
const INJECTIVE_CORE = 'v1.21.0'

// 2. Every other package: the branch it is generated from.
// Generate takes the branch's latest commit, so new protos only need a regenerate. Change a
// branch only to publish from a different one.
const BRANCHES = {
  indexer: 'dev',
  mito: 'dev',
  olp: 'dev',
  abacus: 'main',
  platformServices: 'master',
  wsPriceOracle: 'master',
}

// 3. Package definitions: which repo directories each package is built from. A core source with
// `go.module` names the Go module whose go.mod entry gives its repo and tag: update it only when
// injective-core moves to a new major version (e.g. ibc-go/v8 -> ibc-go/v10); generate stops if
// go.mod doesn't have it. Core's two compatibility pins (protobuf v36.2 and the upstream cometbft
// commit) reproduce files 1.21.0 shipped: they don't move with a chain upgrade.

export const PACKAGES = [
  {
    npmName: '@injectivelabs/core-proto-ts-v2',
    dir: 'core',
    sources: [
      {
        repo: 'InjectiveLabs/injective-core',
        ref: INJECTIVE_CORE,
        kind: 'tree',
        from: 'proto/injective',
        to: 'injective',
      },
      {
        kind: 'buf',
        go: { module: 'github.com/cosmos/cosmos-sdk' },
      },
      {
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/CosmWasm/wasmd' },
      },
      {
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/ibc-go/v8' },
      },
      {
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/gogoproto' },
      },
      {
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cometbft/cometbft' },
      },
      {
        kind: 'buf',
        excludeImports: true,
        go: { module: 'github.com/cosmos/ics23/go' },
      },
      {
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
        ref: 'v36.2',
        kind: 'file',
        from: 'src/google/protobuf/descriptor.proto',
        to: 'google/protobuf/descriptor.proto',
      },
      {
        // Compatibility: the 27 tendermint/* modules 1.21.0 published (from upstream cometbft main,
        // which the old pipeline exported). The fork has none of them. proto/tendermint last changed
        // on main at this commit; it reproduces 1.21.0's files byte for byte.
        repo: 'cometbft/cometbft',
        ref: '1c55dd4f0f98a9542d9fc11335b73f2c1fed1e2a',
        kind: 'tree',
        from: 'proto/tendermint',
        to: 'tendermint',
      },
    ],
  },
  {
    npmName: '@injectivelabs/indexer-proto-ts-v2',
    dir: 'indexer',
    sources: [
      {
        repo: 'InjectiveLabs/injective-indexer',
        ref: BRANCHES.indexer,
        kind: 'flat',
        dirs: ['api/gen/grpc'],
      },
    ],
  },
  {
    npmName: '@injectivelabs/mito-proto-ts-v2',
    dir: 'mito',
    sources: [
      {
        repo: 'MitoFinance/mito-indexer',
        ref: BRANCHES.mito,
        kind: 'flat',
        dirs: ['api/gen/grpc/mito_api/pb'],
      },
    ],
  },
  {
    npmName: '@injectivelabs/olp-proto-ts-v2',
    dir: 'olp',
    sources: [
      {
        repo: 'InjectiveLabs/injective-dmm-be',
        ref: BRANCHES.olp,
        kind: 'flat',
        // The two services the published package carries (the volatility one is a public subpath).
        dirs: [
          'api/gen/olp/gen/grpc/injective_dmm_v2/pb',
          'api/gen/volatility/gen/grpc/injective_volatility_rpc/pb',
        ],
      },
    ],
  },
  {
    npmName: '@injectivelabs/abacus-proto-ts-v2',
    dir: 'abacus',
    sources: [
      {
        repo: 'InjectiveLabs/injective-abacus',
        ref: BRANCHES.abacus,
        kind: 'flat',
        dirs: ['api/gen/grpc/points_svc/pb'],
      },
      {
        kind: 'stub',
        from: 'danielvladco/protobuf/graphql.proto',
        to: 'danielvladco/protobuf/graphql.proto',
      },
    ],
  },
  {
    npmName: '@injectivelabs/tc-abacus-proto-ts-v2',
    dir: 'tcAbacus',
    sources: [
      {
        repo: 'InjectiveLabs/injective-abacus',
        ref: BRANCHES.abacus,
        kind: 'flat',
        dirs: ['api/gen_tc/gen/grpc/injective_tc_abacus_rpc/pb'],
      },
      {
        kind: 'stub',
        from: 'danielvladco/protobuf/graphql.proto',
        to: 'danielvladco/protobuf/graphql.proto',
      },
    ],
  },
  {
    npmName: '@injectivelabs/platform-services-proto-ts-v2',
    dir: 'platform-services',
    sources: [
      {
        repo: 'InjectiveLabs/platform-services',
        ref: BRANCHES.platformServices,
        kind: 'flat',
        dirs: ['api/gen/grpc'],
      },
    ],
  },
  {
    npmName: '@injectivelabs/ws-price-oracle-proto-ts-v2',
    dir: 'ws-price-oracle',
    sources: [
      {
        repo: 'InjectiveLabs/injective-ws-price-oracle',
        ref: BRANCHES.wsPriceOracle,
        kind: 'flat',
        dirs: ['api/gen/grpc/oracle/pb'],
      },
    ],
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
