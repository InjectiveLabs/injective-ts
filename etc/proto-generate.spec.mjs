import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPackage } from '../protoV2/packages.mjs'
import {
  assertGeneratedCurrent,
  assertGeneratedUnedited,
  configDigest,
  generatedDigest,
  stubDigests,
} from '../protoV2/scripts/build.mjs'
import { goSource, parseGoMod } from '../protoV2/scripts/generate.mjs'

const goMod = () =>
  parseGoMod(`module github.com/InjectiveLabs/injective-core

require (
	github.com/CosmWasm/wasmd v0.54.10
	github.com/cometbft/cometbft v1.0.1
	github.com/cosmos/cosmos-sdk v0.50.15
	github.com/cosmos/gogoproto v1.7.2
	github.com/cosmos/ibc-apps/middleware/packet-forward-middleware/v8 v8.2.0
	github.com/cosmos/ibc-go/v8 v8.7.0
	github.com/cosmos/ics23/go v0.11.0
)

replace (
	github.com/CosmWasm/wasmd => github.com/InjectiveLabs/wasmd v0.54.12-inj.1
	github.com/cometbft/cometbft => github.com/InjectiveLabs/cometbft v1.0.1-inj.11
	github.com/cosmos/cosmos-sdk => github.com/InjectiveLabs/cosmos-sdk v0.50.15-inj.4
	github.com/cosmos/gogoproto => github.com/InjectiveLabs/gogoproto v1.7.2-inj.2
	github.com/cosmos/ibc-apps/middleware/packet-forward-middleware/v8 => github.com/InjectiveLabs/ibc-apps/middleware/packet-forward-middleware/v8 v8.2.0-inj.5
	github.com/cosmos/ibc-go/v8 => github.com/InjectiveLabs/ibc-go/v8 v8.7.0-inj.5
)
`)

describe('goSource', () => {
  it('clones every core dependency at the fork and tag go.mod resolves it to', () => {
    const resolved = findPackage('core')
      .sources.filter((s) => s.go)
      .map((s) => goSource(goMod(), s.go.module))

    expect(resolved).toEqual([
      { repo: 'InjectiveLabs/cosmos-sdk', ref: 'v0.50.15-inj.4' },
      { repo: 'InjectiveLabs/wasmd', ref: 'v0.54.12-inj.1' },
      { repo: 'InjectiveLabs/ibc-go', ref: 'v8.7.0-inj.5' },
      { repo: 'InjectiveLabs/gogoproto', ref: 'v1.7.2-inj.2' },
      { repo: 'InjectiveLabs/cometbft', ref: 'v1.0.1-inj.11' },
      { repo: 'cosmos/ics23', ref: 'go/v0.11.0' },
      {
        repo: 'InjectiveLabs/ibc-apps',
        ref: 'middleware/packet-forward-middleware/v8.2.0-inj.5',
      },
    ])
  })

  it('applies a version-specific replace only to that required version', () => {
    const versioned = (required, replaced) =>
      goSource(
        parseGoMod(
          `require github.com/cosmos/cosmos-sdk ${required}\nreplace github.com/cosmos/cosmos-sdk ${replaced} => github.com/InjectiveLabs/cosmos-sdk v0.50.16-inj.1`,
        ),
        'github.com/cosmos/cosmos-sdk',
      )

    expect(versioned('v0.50.16', 'v0.50.16')).toEqual({
      repo: 'InjectiveLabs/cosmos-sdk',
      ref: 'v0.50.16-inj.1',
    })
    expect(versioned('v0.50.14', 'v0.50.16')).toEqual({
      repo: 'cosmos/cosmos-sdk',
      ref: 'v0.50.14',
    })
  })

  it('stops when go.mod does not have the module (a new major version)', () => {
    expect(() => goSource(goMod(), 'github.com/cosmos/ibc-go/v10')).toThrow(
      /github\.com\/cosmos\/ibc-go\/v10 is not in injective-core's go\.mod: update its go\.module/,
    )
  })
})

describe('assertGeneratedCurrent', () => {
  const abacus = findPackage('abacus')
  const tools = { protoc: '32.1', plugin: '2.11.1', buf: '1.73.0' }
  const manifest = {
    stubs: stubDigests(abacus),
    config: configDigest(abacus),
    tools,
  }

  it('passes when src/generated matches the pins and installed tools', () => {
    expect(() => assertGeneratedCurrent(abacus, manifest, tools)).not.toThrow()
  })

  it('fails after a stub changes', () => {
    const edited = Object.fromEntries(
      Object.keys(manifest.stubs).map((file) => [file, '0'.repeat(64)]),
    )

    expect(Object.keys(manifest.stubs)).toContain(
      'danielvladco/protobuf/graphql.proto',
    )
    expect(() =>
      assertGeneratedCurrent(abacus, manifest, tools, edited),
    ).toThrow(/stubs: protoV2\/stubs changed/)
  })

  it.each([
    [
      'a pinned ref',
      (p) => ({
        ...p,
        sources: p.sources.map((s) => (s.repo ? { ...s, ref: 'v9.9.9' } : s)),
      }),
    ],
    [
      'a source path',
      (p) => ({
        ...p,
        sources: p.sources.map((s, i) =>
          i === 0 ? { ...s, from: 'proto/other' } : s,
        ),
      }),
    ],
    [
      'a stub destination',
      (p) => ({
        ...p,
        sources: p.sources.map((s) =>
          s.kind === 'stub' ? { ...s, to: 'elsewhere/graphql.proto' } : s,
        ),
      }),
    ],
    ['the source order', (p) => ({ ...p, sources: [...p.sources].reverse() })],
  ])('fails after %s changes', (_, edit) => {
    expect(() => assertGeneratedCurrent(edit(abacus), manifest, tools)).toThrow(
      /config: the packages\.mjs entry for abacus/,
    )
  })

  it('fails after a generator tool changes', () => {
    expect(() =>
      assertGeneratedCurrent(abacus, manifest, { ...tools, plugin: '2.12.0' }),
    ).toThrow(/plugin: generated with 2\.11\.1; installed 2\.12\.0/)
  })
})

describe('assertGeneratedUnedited', () => {
  const generated = () => {
    const dir = mkdtempSync(join(tmpdir(), 'proto-generated-'))

    writeFileSync(
      join(dir, 'a_pb.ts'),
      'import { B } from "./b_pb";\nexport interface A { b?: B }\n',
    )
    writeFileSync(join(dir, 'b_pb.ts'), 'export interface B { name: string }\n')

    return { dir, manifest: { content: generatedDigest(dir) } }
  }

  it('passes for what generate wrote, and after build transformed it in place', () => {
    const { dir, manifest } = generated()

    expect(() => assertGeneratedUnedited(dir, manifest)).not.toThrow()
    writeFileSync(
      join(dir, 'a_pb.ts'),
      'import { B } from "./b_pb.js";\nexport interface A { b?: B }\n',
    )
    expect(() => assertGeneratedUnedited(dir, manifest)).not.toThrow()
  })

  it.each([
    [
      'an edited file',
      (dir) =>
        writeFileSync(
          join(dir, 'b_pb.ts'),
          'export interface B { name: number }\n',
        ),
    ],
    [
      'an added file',
      (dir) => writeFileSync(join(dir, 'c_pb.ts'), 'export interface C {}\n'),
    ],
    ['a removed file', (dir) => rmSync(join(dir, 'b_pb.ts'))],
  ])('fails for %s', (_, change) => {
    const { dir, manifest } = generated()

    change(dir)
    expect(() => assertGeneratedUnedited(dir, manifest)).toThrow(
      /is not what protos:generate wrote/,
    )
  })
})
