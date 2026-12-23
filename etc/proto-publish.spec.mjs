import { describe, expect, it } from 'vitest'
import {
  checkPublish,
  nextPatch,
  normalizeTag,
  parseCli,
} from '../protoV2/scripts/publish.mjs'

const ok = { version: '1.22.0', tag: 'latest', branch: 'master', dirty: '' }

describe('checkPublish', () => {
  it('allows a clean release from master', () => {
    expect(checkPublish(ok)).toEqual([])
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
    ['a dirty tree', { dirty: ' M proto/x' }, /dirty:\n M proto\/x/],
    [
      'latest from a non-master branch',
      { branch: 'feat/x' },
      /only move from master/,
    ],
    ['a master behind its upstream', { behind: 2 }, /2 commits behind/],
  ])('refuses %s', (_label, change, reason) => {
    const reasons = checkPublish({ ...ok, ...change })

    expect(reasons.some((r) => reason.test(r))).toBe(true)
  })
})

describe('normalizeTag', () => {
  it('trims like npm, so a padded latest is still latest for the release rules', () => {
    expect(normalizeTag(' latest ')).toBe('latest')
    expect(
      checkPublish({ ...ok, branch: 'feat/x', tag: normalizeTag(' latest ') }),
    ).toContainEqual(expect.stringMatching(/only move from master/))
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
