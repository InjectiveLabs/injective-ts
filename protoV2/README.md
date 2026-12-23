# protoV2: generated protobuf packages

TypeScript for Injective's protobuf definitions, generated with `@protobuf-ts/plugin` and
published as eight `@injectivelabs/*-proto-ts-v2` packages that `@injectivelabs/sdk-ts` depends on.

`protoV2/` is its own pnpm root (`pnpm-workspace.yaml`, `pnpm-lock.yaml`). Every tool is pinned
there: protoc, buf, the protobuf-ts plugin, esbuild and TypeScript. The root workspace never
installs it.

## Commands (from the repo root)

```bash
pnpm protos:generate --all        # or: pnpm protos:generate core
pnpm protos:publish core          # next patch after npm's latest, like publish.sh did
pnpm protos:publish core 1.22.0   # or an explicit version
pnpm protos:publish core 1.22.0-alpha.0 --tag alpha   # a prerelease needs its version
```

Each package also has its own scripts, named like before: `pnpm generate:indexer-proto-ts` and
`pnpm publish:indexer-proto-ts` (`tc-abacus` for `tcAbacus`). They run the commands above
and pass extra arguments through.

`protos:generate` clones the pinned sources with your own git credentials (most of them are
private), then builds `protoV2/<pkg>/proto-ts`, the directory that gets published. Clones are
shallow and partial: they download only `.proto` files, buf config and injective-core's `go.mod`.

## Layout

| Path                          | What it is                                                                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages.mjs`                | The single source: the tags and branches to update (top), then each package's npm name, directory and sources                                                     |
| `scripts/generate.mjs`        | Clones, assembles one proto tree, runs protoc, writes `src/generated` and its `manifest.json`                                                                     |
| `scripts/transform.mjs`       | Adds `.js` to relative import and export specifiers                                                                                                               |
| `scripts/build.mjs`           | Transform, one esbuild pass (es2020), tsc declarations (nodenext), the root barrel, package.json                                                                  |
| `scripts/publish.mjs`         | The guarded publish                                                                                                                                               |
| `<pkg>/src/index.template.ts` | Hand-written root barrel (its export names are public API)                                                                                                        |
| `package.json.template`       | The published package.json, shared by every package; the build adds `name` (from `packages.mjs`) and the `injective` provenance field, and publish sets `version` |
| `stubs/`                      | Stand-ins for imports the sources don't ship (the graphql options proto used by abacus)                                                                           |

`src/generated`, `src/index.ts` and `proto-ts` are build output and are gitignored.

## Sources

What to update sits at the top of `packages.mjs`: `INJECTIVE_CORE` holds the injective-core
release tag (change it on a chain upgrade), `BRANCHES` the branch each other package follows (`dev`,
`main` or `master`). Generate records the commit it used in `manifest.json` and the published
`package.json` (`injective.sources`).

Core's dependencies (cosmos-sdk, wasmd, ibc-go, gogoproto, cometbft, ics23,
packet-forward-middleware) come from that release's `go.mod`: generate clones injective-core first,
then clones each source's Go module (`go.module`) from the repo and tag its `replace` line names, or
its `require` line if there is none, and prints each `repo@tag` it clones. A tag of the form
`<subdir>/<version>` (ics23, ibc-apps) is used for a module in a subdirectory. Generate stops if
`go.mod` doesn't have a module, which happens when injective-core moves to a new major version
(e.g. `ibc-go/v8` to `ibc-go/v10`): update that source's `go.module`. Sources are applied in order;
a later source that changes a file is logged.
Core's last two sources are compatibility pins that don't move with a chain upgrade: protobuf
v36.2's `descriptor.proto`, which reproduces the copy 1.21.0 shipped, and upstream cometbft's
`proto/tendermint` at a fixed commit, for the 27 `tendermint/*` modules 1.21.0 published that the
cometbft fork no longer has. Removing those modules would need an explicitly breaking release.

**Stale-generation check.** `src/generated` is gitignored, so `build` (and therefore publish)
refuses unless its `manifest.json` matches a sha256 of the package's `packages.mjs` entry plus
`scripts/generate.mjs`, the stub files, and the installed protoc, plugin and buf versions, and
unless the generated `.ts` files hash to what generate recorded (hashed after the transform, so a
build's in-place transform doesn't change it). Editing `generate.mjs` therefore requires
regenerating.

Non-core packages copy their protos flat, because the published paths are
`generated/<basename>_pb`. A basename collision fails the run.

To pick up new protos, run generate (for a branch) or change the `ref` first.

## Output

- `.d.ts` files are real declarations, emitted by tsc under `nodenext`, with `.js` import paths.
- `package.json` carries an `"injective"` provenance field: the manifest (source commits, hashes,
  tool versions) and `build` (the commit the package was built from).

## Publish

`protos:publish <pkg> [version] [--tag alpha]` publishes the next patch after npm's `latest` when no
version is given (a new package needs its first version). It refuses when any of these holds:

- the working tree is dirty
- the build isn't from `HEAD`
- the version already exists
- a prerelease would go to `latest`
- `latest` would move from a branch other than master
- `latest` would move backwards

The rules are `checkPublish` in `scripts/publish.mjs`, tested in `etc/proto-publish.spec.mjs`. They
check npm as it is before publishing, so two people publishing the same package at once could still
move `latest` backwards: publish one release at a time.
Publish from master, then bump the pins in `packages/sdk-ts/package.json`: sdk-ts's build and tests
are the check that a new version works.
