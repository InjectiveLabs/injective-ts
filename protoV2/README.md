# protoV2: generated protobuf packages

TypeScript for Injective's protobuf definitions, generated with `@protobuf-ts/plugin` and
published as eight `@injectivelabs/*-proto-ts-v2` packages that `@injectivelabs/sdk-ts` depends on.

`protoV2/` is its own pnpm root (`pnpm-workspace.yaml`, `pnpm-lock.yaml`). Every tool is pinned
there: protoc, buf, the protobuf-ts plugin, esbuild and TypeScript. The root workspace never
installs it.

## Commands (from the repo root)

```bash
pnpm protos:generate --all        # or: pnpm protos:generate core
pnpm protos:verify --all          # or one package; add --proof-only to skip the local-build checks
pnpm protos:publish core 1.22.0   # add --tag alpha for a prerelease
```

`protos:generate` clones the pinned sources with your own git credentials (most of them are
private), then builds `protoV2/<pkg>/proto-ts`, the directory that gets published. Clones are
shallow and partial: they download only `.proto` files, buf config and injective-core's `go.mod`.

## Layout

| Path                          | What it is                                                                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages.mjs`                | The single source: npm name, directory, pinned sources (repo, tag, directory), marker files                                                                       |
| `scripts/generate.mjs`        | Clones, assembles one proto tree, runs protoc, writes `src/generated` and its `manifest.json`                                                                     |
| `scripts/transform.mjs`       | Adds `.js` to relative imports and `/*#__PURE__*/` to the top-level singletons; the purity gate                                                                   |
| `scripts/build.mjs`           | Transform, one esbuild pass (es2020), tsc declarations (nodenext), the root barrel, package.json                                                                  |
| `scripts/verify.mjs`          | Build-equivalence proof, source-change report, smoke/publint/attw/declaration checks, sdk-ts against the local build                                              |
| `scripts/publish.mjs`         | The guarded publish                                                                                                                                               |
| `<pkg>/src/index.template.ts` | Hand-written root barrel (its export names are public API)                                                                                                        |
| `package.json.template`       | The published package.json, shared by every package; the build adds `name` (from `packages.mjs`) and the `injective` provenance field, and publish sets `version` |
| `stubs/`                      | Stand-ins for imports the sources don't ship (the graphql options proto used by abacus)                                                                           |

`src/generated`, `src/index.ts`, `proto-ts` and `verify-report.txt` are build output and are gitignored.

## Sources

Core pins come from injective-core's `go.mod`. `generate.mjs` clones injective-core and fails
unless its `require`/`replace` entries resolve each source's Go module to the repo and tag
`packages.mjs` clones. Sources are applied in order. A later source that changes a file is logged,
and the log goes into `manifest.json`. The last core source is a `file` source: protobuf v36.2's
`descriptor.proto`, which reproduces the copy 1.21.0 shipped.

**Legacy modules (core).** 1.21.0 published 27 `tendermint/*` modules that the cometbft fork no
longer has. They stay a compatibility surface: `legacy` in `packages.mjs` pins upstream cometbft
to a commit, and generate runs a separate protoc pass for them into its own directory, then copies
only `tendermint/**` into `src/generated`. It fails if a legacy proto has the same path as a main
source. Removing them would need an explicitly breaking release.

**Stale-generation check.** `src/generated` is gitignored, so `build` (and therefore publish)
refuses unless its `manifest.json` matches the current source pins, the legacy pin, a sha256 of
the package's `packages.mjs` entry plus `scripts/generate.mjs`, a sha256 of every stub file, and
the installed protoc, plugin and buf versions, and unless the generated files are the ones
generate wrote: generate records a sha256 of every `.ts` file (after the transform, so the
in-place transform of a build doesn't change it) and build recomputes it. The fingerprint is also
published in the `injective.content` provenance field.

Non-core packages copy their protos flat, because the published paths are
`generated/<basename>_pb`. A basename collision fails the run.

To move a pin, change the tag in `packages.mjs`, run generate, then verify. Review the
source-change report in `<pkg>/verify-report.txt`. Every proto subpath sdk-ts imports must
still exist.

## Output

- Every top-level `new X$Type()` / `new ServiceType(` is annotated `/*#__PURE__*/`, so bundlers
  drop the messages an app doesn't use. Both constructors only touch the new object, and
  protobuf-ts has no global registry. The build fails if anything at module top level is left
  unannotated, in the generated `.ts` and again in the emitted JS.
- `.d.ts` files are real declarations, emitted by tsc under `nodenext`, with `.js` import paths.
- `package.json` carries `"injective": { sources: [{ repo, tag, commit }], tools, build }`.

## Verify

`verify.mjs` checks the following:

- **Build-equivalence proof.** It downloads the published tarball at the version sdk-ts pins and
  renames its `generated/*.d.ts` to `.ts`: those files are byte-identical generator output. It
  rebuilds them with this pipeline and compares against the tarball's JS, with comments stripped
  and both sides printed through the same esbuild. No clones or credentials are needed. A tarball
  this pipeline built (its `package.json` has `injective.build`) ships real declarations, so the
  proof is skipped for it, and the source-change report compares its `.d.ts` files with the
  candidate's.
- **Local build** (after generate):
  - source changes against the tarball: the generator output for tarballs from the old pipeline,
    the declarations for tarballs from this one
  - **compatibility, on the packed candidate** (`npm pack` of the build): every module the
    published version has still ships with its `.js` and `.d.ts` and still declares every name
    it declared. Root exports may drop only names whose target file never existed.
  - **schema, on the packed candidate**: every message field (by number, with its name, type,
    cardinality and options), enum value and RPC of the published version is still there and
    unchanged, read from the protobuf-ts runtime metadata. Additions are allowed and listed.
  - every sdk-ts subpath still exists
  - marker files are present
  - a Node import of every file
  - `tsc --noEmit` over every `.d.ts` with `skipLibCheck: false`
  - `publint` and `attw --profile esm-only`
- **sdk-ts against the local build.** It runs `type-check` (through the gitignored
  `packages/sdk-ts/tsconfig.protos.json`), then the golden-bytes spec
  (`etc/proto-golden.spec.mjs`) and the sdk-ts unit suite under `vitest.protos.config.ts`. Both
  run against the packed candidate, not the build directory: the archive is linked into a scratch
  consumer's `node_modules`, and the proto imports resolve from there through its `exports`
  (type-check reads the packed files). Only the packages being verified are swapped in; the rest
  stay at sdk-ts's pins. Specs that call live endpoints run too, so verify needs those endpoints up;
  vitest's exit status decides.

## Publish

`protos:publish <pkg> <version> [--tag alpha]` refuses when any of these holds:

- the working tree is dirty
- the build isn't from `HEAD`
- verify fails
- the version already exists
- a prerelease would go to `latest`
- `latest` would move from a branch other than master
- `latest` would move backwards

The rules are `checkPublish` in `scripts/publish.mjs`, tested in `etc/proto-publish.spec.mjs`.
It prints the `npm pack --dry-run` file list, then publishes. Publish from master, then bump the
pins in `packages/sdk-ts/package.json`.
