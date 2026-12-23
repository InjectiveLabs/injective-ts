import { describe, expect, it } from 'vitest'
import {
  checkPublish,
  compareVersions,
  nextPatch,
  normalizeTag,
  parseCli,
} from '../protoV2/scripts/publish.mjs'

const ok = {
  version: '1.22.0',
  tag: 'latest',
  branch: 'master',
  currentLatest: '1.21.0',
  exists: false,
  dirty: false,
  buildCommit: 'abc',
  head: 'abc',
}

describe('checkPublish', () => {
  it('allows a clean release from master', () => {
    expect(checkPublish(ok)).toEqual([])
  })

  it('allows the first publish of a new package', () => {
    expect(checkPublish({ ...ok, currentLatest: null })).toEqual([])
  })

  it('allows a prerelease on another tag from any branch', () => {
    expect(
      checkPublish({
        ...ok,
        version: '1.22.0-alpha.0',
        tag: 'alpha',
        branch: 'feat/x',
      }),
    ).toEqual([])
  })

  it.each([
    [
      'a missing or non-semver version',
      { version: undefined },
      /explicit semver/,
    ],
    ['a dirty tree', { dirty: true }, /dirty/],
    ['a build that is not HEAD', { buildCommit: 'old' }, /not HEAD/],
    ['an existing version', { exists: true }, /already on npm/],
    ['a prerelease on latest', { version: '1.22.0-alpha.0' }, /prerelease/],
    [
      'latest from a non-master branch',
      { branch: 'feat/x' },
      /only move from master/,
    ],
    ['latest moving backwards', { version: '1.20.9' }, /backwards/],
  ])('refuses %s', (_label, change, reason) => {
    const reasons = checkPublish({ ...ok, ...change })

    expect(reasons.some((r) => reason.test(r))).toBe(true)
  })
})

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.4', -1],
    ['1.10.0', '1.9.0', 1],
    ['1.2.3', '1.2.3', 0],
  ])('%s vs %s', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign)
  })
})

describe('normalizeTag', () => {
  it('trims like npm, so a padded latest is still latest for the release rules', () => {
    expect(normalizeTag(' latest ')).toBe('latest')
    expect(
      checkPublish({
        ...ok,
        version: '1.22.0-alpha.0',
        tag: normalizeTag(' latest '),
      }),
    ).toContainEqual(expect.stringMatching(/prerelease/))
  })

  it.each(['', '  ', '1.2', 'alpha beta', undefined])('rejects %j', (raw) => {
    expect(() => normalizeTag(raw)).toThrow(/invalid --tag/)
  })
})

describe('parseCli', () => {
  it('defaults to latest', () => {
    expect(parseCli(['core', '1.22.0'])).toEqual({
      name: 'core',
      version: '1.22.0',
      tag: 'latest',
    })
  })

  it('leaves the version out for the automatic bump', () => {
    expect(parseCli(['core'])).toEqual({
      name: 'core',
      version: undefined,
      tag: 'latest',
    })
  })

  it('reads --tag', () => {
    expect(parseCli(['core', '1.22.0-alpha.0', '--tag', 'alpha']).tag).toBe(
      'alpha',
    )
  })

  it.each([
    [['core', '1.22.0', '--dry-run']],
    [['core', '1.22.0', '--tag']],
    [['core', '1.22.0', '--tag=']],
    [[]],
    [['core', '--tag', 'alpha']],
    [['core', '1.22.0', 'extra']],
  ])('rejects %j', (args) => {
    expect(() => parseCli(args)).toThrow()
  })
})

describe('nextPatch', () => {
  it.each([
    ['1.21.5', '1.21.6'],
    ['1.0.9', '1.0.10'],
  ])('%s -> %s', (latest, next) => {
    expect(nextPatch(latest)).toBe(next)
  })
})
