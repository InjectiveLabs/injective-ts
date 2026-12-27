// Tests for etc/publish.cjs. It runs the real script in a temp workspace with stub `npm` and
// `pnpm` executables on PATH, so nothing contacts npm or publishes anything.
//
// Stub controls (env vars):
//   EXISTING  space-separated name@version entries `npm view` reports as already on npm
//   FAILPACK  space-separated package names whose `pnpm pack` fails
//   FAILPUB   space-separated tarball names whose `npm publish` fails
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = resolve(import.meta.dirname, 'publish.cjs')

const NPM_STUB = `#!/bin/bash
if [ "$1" = view ]; then
  echo "view $2" >> "$CALLS"
  [[ " $EXISTING " == *" $2 "* ]]
  exit $?
fi
if [ "$1" = publish ]; then
  echo "publish $2" >> "$CALLS"
  [[ " $FAILPUB " == *" $2 "* ]] && exit 1
  exit 0
fi
`

const PNPM_STUB = `#!/bin/bash
# pnpm --dir <dir> pack --pack-destination <dest>
name=$(node -p "require('./$2/package.json').name")
[[ " $FAILPACK " == *" $name "* ]] && exit 1
dest="$5"
# like real pnpm, resolve a relative destination against the package dir
[[ "$dest" != /* ]] && dest="$2/$dest"
touch "$dest/$(echo "$name" | sed 's/@//;s/\\//-/')-1.0.0.tgz"
`

let workdir

const writeExecutable = (path, content) => {
  writeFileSync(path, content)
  chmodSync(path, 0o755)
}

// Packages: @s/a, @s/b, @s/c under packages/, @s/w under packages/wallets/
const setupWorkspace = () => {
  workdir = mkdtempSync(join(tmpdir(), 'publish-spec-'))

  for (const [dir, name] of [
    ['packages/a', '@s/a'],
    ['packages/b', '@s/b'],
    ['packages/c', '@s/c'],
    ['packages/wallets/w', '@s/w'],
  ]) {
    mkdirSync(join(workdir, dir), { recursive: true })
    writeFileSync(
      join(workdir, dir, 'package.json'),
      JSON.stringify({ name, version: '1.0.0' }),
    )
  }

  mkdirSync(join(workdir, 'bin'))
  writeExecutable(join(workdir, 'bin/npm'), NPM_STUB)
  writeExecutable(join(workdir, 'bin/pnpm'), PNPM_STUB)
}

const publish = ({ mode, ...stubEnv }) => {
  const result = spawnSync('node', [SCRIPT], {
    cwd: workdir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(workdir, 'bin')}:${process.env.PATH}`,
      DIST_TAG: 'alpha',
      MODE: mode,
      CALLS: join(workdir, 'calls.log'),
      GITHUB_STEP_SUMMARY: join(workdir, 'step-summary.md'),
      EXISTING: '',
      FAILPACK: '',
      FAILPUB: '',
      ...stubEnv,
    },
  })

  const read = (file) =>
    existsSync(join(workdir, file))
      ? readFileSync(join(workdir, file), 'utf8')
      : ''
  const names = (list) => list.map((pkg) => pkg.name)
  const summary = JSON.parse(read('pnpm-publish-summary.json'))
  const calls = read('calls.log').split('\n').filter(Boolean)

  return {
    status: result.status,
    output: result.stdout + result.stderr,
    stepSummary: read('step-summary.md'),
    published: names(summary.publishedPackages),
    failed: names(summary.failedPackages),
    publishCalls: calls.filter((call) => call.startsWith('publish')),
    viewCalls: calls.filter((call) => call.startsWith('view')),
    leftoverTarballs: readdirSync(workdir).filter((f) => f.endsWith('.tgz')),
  }
}

describe('etc/publish.cjs', () => {
  beforeEach(setupWorkspace)
  afterEach(() => rmSync(workdir, { recursive: true, force: true }))

  it('publishes every package and exits 0 on a clean release', () => {
    const run = publish({ mode: 'publish_release' })

    expect(run.status).toBe(0)
    expect(run.publishCalls).toHaveLength(4)
    expect(run.published).toEqual(['@s/a', '@s/b', '@s/c', '@s/w'])
    expect(run.failed).toEqual([])
    expect(run.leftoverTarballs).toEqual([])
  })

  it('ignores private packages', () => {
    mkdirSync(join(workdir, 'packages/p'))
    writeFileSync(
      join(workdir, 'packages/p/package.json'),
      JSON.stringify({ name: '@s/p', version: '1.0.0', private: true }),
    )

    const run = publish({ mode: 'publish_release' })

    expect(run.status).toBe(0)
    expect(run.published).toEqual(['@s/a', '@s/b', '@s/c', '@s/w'])
    expect(run.failed).toEqual([])
  })

  it('publishes nothing when any package fails to pack, and reports the held-back ones', () => {
    const run = publish({ mode: 'publish_release', FAILPACK: '@s/b' })

    expect(run.status).toBe(1)
    expect(run.publishCalls).toEqual([])
    expect(run.published).toEqual([])
    expect(run.failed).toEqual(['@s/b', '@s/a', '@s/c', '@s/w'])
    expect(run.stepSummary).toContain('**FAILED** (pack)')
    expect(run.stepSummary).toContain('**NOT PUBLISHED**')
    expect(run.leftoverTarballs).toEqual([])
  })

  it('on a partial publish failure still publishes the rest, writes the reports and exits 1', () => {
    const run = publish({ mode: 'publish_release', FAILPUB: 's-b-1.0.0.tgz' })

    expect(run.status).toBe(1)
    expect(run.publishCalls).toHaveLength(4)
    expect(run.published).toEqual(['@s/a', '@s/c', '@s/w'])
    expect(run.failed).toEqual(['@s/b'])
    expect(run.stepSummary).toContain('| @s/b | 1.0.0 | **FAILED** |')
    expect(run.output).toContain('::error::Failed to publish: @s/b@1.0.0')
    expect(run.output).toContain('Re-run failed jobs')
  })

  it('skips versions already on npm in a release re-run, and counts them as published', () => {
    const run = publish({
      mode: 'publish_release',
      EXISTING: '@s/a@1.0.0 @s/c@1.0.0',
    })

    expect(run.status).toBe(0)
    expect(run.publishCalls).toEqual([
      'publish s-b-1.0.0.tgz',
      'publish s-w-1.0.0.tgz',
    ])
    expect(run.published).toEqual(['@s/a', '@s/c', '@s/b', '@s/w'])
    expect(run.stepSummary).toContain('| @s/a | 1.0.0 | skipped |')
  })

  it('exits 0 when every package is already on npm', () => {
    const run = publish({
      mode: 'publish_release',
      EXISTING: '@s/a@1.0.0 @s/b@1.0.0 @s/c@1.0.0 @s/w@1.0.0',
    })

    expect(run.status).toBe(0)
    expect(run.publishCalls).toEqual([])
    expect(run.failed).toEqual([])
  })

  it('never skips in canary/beta mode: an existing version fails loudly', () => {
    const run = publish({
      mode: 'direct_publish',
      EXISTING: '@s/a@1.0.0',
      FAILPUB: 's-a-1.0.0.tgz',
    })

    expect(run.status).toBe(1)
    expect(run.viewCalls).toEqual([])
    expect(run.publishCalls).toHaveLength(4)
    expect(run.failed).toEqual(['@s/a'])
    expect(run.output).toContain('Push a new canary/beta commit')
  })
})
