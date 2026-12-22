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
import { assertGoPins, expectedGoPin } from '../protoV2/scripts/generate.mjs'

const core = findPackage('core').sources

const goModFor = (sources) =>
  [
    'module github.com/InjectiveLabs/injective-core',
    'require (',
    ...sources
      .filter((s) => s.go)
      .map((s) => `\t${s.go.module} ${expectedGoPin(s).version}`),
    ')',
    'replace (',
    ...sources
      .filter((s) => s.go)
      .map((s) => {
        const { path, version } = expectedGoPin(s)

        return `\t${s.go.module} => ${path} ${version}`
      }),
    ')',
  ].join('\n')

describe('expectedGoPin', () => {
  it('derives the go.mod path and version from the cloned repo and tag', () => {
    expect(
      expectedGoPin({
        repo: 'InjectiveLabs/cosmos-sdk',
        tag: 'v0.50.15-inj.4',
      }),
    ).toEqual({
      path: 'github.com/InjectiveLabs/cosmos-sdk',
      version: 'v0.50.15-inj.4',
    })
    expect(
      expectedGoPin({ repo: 'InjectiveLabs/ibc-go', tag: 'v8.7.0-inj.5' }),
    ).toEqual({
      path: 'github.com/InjectiveLabs/ibc-go/v8',
      version: 'v8.7.0-inj.5',
    })
    expect(expectedGoPin({ repo: 'cosmos/ics23', tag: 'go/v0.11.0' })).toEqual({
      path: 'github.com/cosmos/ics23/go',
      version: 'v0.11.0',
    })
    expect(
      expectedGoPin({
        repo: 'InjectiveLabs/ibc-apps',
        tag: 'middleware/packet-forward-middleware/v8.2.0-inj.5',
      }),
    ).toEqual({
      path: 'github.com/InjectiveLabs/ibc-apps/middleware/packet-forward-middleware/v8',
      version: 'v8.2.0-inj.5',
    })
  })
})

describe('assertGoPins', () => {
  it('passes when go.mod resolves every source to what generate clones', () => {
    expect(() => assertGoPins(core, goModFor(core))).not.toThrow()
  })

  it('fails when only the clone tag changes', () => {
    const moved = core.map((s) =>
      s.repo === 'InjectiveLabs/cosmos-sdk'
        ? { ...s, tag: 'v0.50.16-inj.1' }
        : s,
    )

    expect(() => assertGoPins(moved, goModFor(core))).toThrow(
      /cosmos-sdk.*v0\.50\.16-inj\.1.*go\.mod has github\.com\/InjectiveLabs\/cosmos-sdk v0\.50\.15-inj\.4/,
    )
  })

  it('applies a version-specific replace only to that required version', () => {
    const sdk = core.find((s) => s.repo === 'InjectiveLabs/cosmos-sdk')
    const others = core.filter((s) => s !== sdk)
    const goMod = (required, replaced) =>
      [
        goModFor(others),
        `require github.com/cosmos/cosmos-sdk ${required}`,
        `replace github.com/cosmos/cosmos-sdk ${replaced} => github.com/InjectiveLabs/cosmos-sdk ${sdk.tag}`,
      ].join('\n')

    expect(() =>
      assertGoPins(core, goMod('v0.50.16', 'v0.50.16')),
    ).not.toThrow()
    expect(() => assertGoPins(core, goMod('v0.50.14', 'v0.50.16'))).toThrow(
      /cosmos-sdk.*go\.mod has github\.com\/cosmos\/cosmos-sdk v0\.50\.14/,
    )
  })

  it('fails when the clone repo is not the go.mod replacement', () => {
    const upstream = core.map((s) =>
      s.repo === 'InjectiveLabs/cometbft'
        ? { ...s, repo: 'cometbft/cometbft' }
        : s,
    )

    expect(() => assertGoPins(upstream, goModFor(core))).toThrow(/cometbft/)
  })
})

describe('assertGeneratedCurrent', () => {
  const abacus = findPackage('abacus')
  const tools = { protoc: '32.1', plugin: '2.11.1', buf: '1.73.0' }
  const manifest = {
    sources: abacus.sources
      .filter((s) => s.repo)
      .map(({ repo, tag }) => ({ repo, tag, commit: 'abc' })),
    stubs: stubDigests(abacus),
    config: configDigest(abacus),
    tools,
  }

  it('passes when src/generated matches the pins and installed tools', () => {
    expect(() => assertGeneratedCurrent(abacus, manifest, tools)).not.toThrow()
  })

  it('fails after a pin moves without regenerating', () => {
    const moved = {
      ...abacus,
      sources: abacus.sources.map((s) =>
        s.repo ? { ...s, tag: 'v9.9.9' } : s,
      ),
    }

    expect(() => assertGeneratedCurrent(moved, manifest, tools)).toThrow(
      /stale.*\n.*injective-abacus@v9\.9\.9/,
    )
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

  it('fails when the legacy pin moves or the manifest has no legacy run', () => {
    const core = findPackage('core')
    const coreManifest = {
      sources: core.sources.map(({ repo, tag }) => ({ repo, tag })),
      legacy: { repo: core.legacy.repo, commit: core.legacy.commit },
      stubs: {},
      config: configDigest(core),
      tools,
    }

    expect(() =>
      assertGeneratedCurrent(core, coreManifest, tools, {}),
    ).not.toThrow()
    expect(() =>
      assertGeneratedCurrent(
        core,
        { ...coreManifest, legacy: undefined },
        tools,
        {},
      ),
    ).toThrow(
      /legacy: generated from none; packages.mjs pins cometbft\/cometbft@1c55dd4f/,
    )
  })

  it.each([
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
  ])('fails after %s changes with the same repo and tag', (_, edit) => {
    expect(() => assertGeneratedCurrent(edit(abacus), manifest, tools)).toThrow(
      /config: the packages\.mjs entry for abacus/,
    )
  })

  it('fails after a legacy path changes with the same commit', () => {
    const core = findPackage('core')
    const coreManifest = {
      sources: core.sources.map(({ repo, tag }) => ({ repo, tag })),
      legacy: { repo: core.legacy.repo, commit: core.legacy.commit },
      stubs: {},
      config: configDigest(core),
      tools,
    }
    const moved = { ...core, legacy: { ...core.legacy, from: 'proto/other' } }

    expect(() =>
      assertGeneratedCurrent(moved, coreManifest, tools, {}),
    ).toThrow(/config: the packages\.mjs entry for core/)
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

  it('fails for a manifest without a content fingerprint', () => {
    const { dir } = generated()

    expect(() => assertGeneratedUnedited(dir, {})).toThrow(
      /predates content fingerprints/,
    )
  })
})
