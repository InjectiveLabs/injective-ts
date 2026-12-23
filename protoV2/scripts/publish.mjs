#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { findPackage } from '../packages.mjs'
import { PROTO_ROOT, buildPackage } from './build.mjs'

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export function compareVersions(a, b) {
  const [pa, pb] = [a, b].map((v) => v.match(SEMVER).slice(1, 4).map(Number))

  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
}

export function normalizeTag(raw) {
  const tag = String(raw ?? '').trim()

  if (!/^[a-z][a-z0-9._-]*$/i.test(tag)) {
    throw new Error(`invalid --tag "${raw}"`)
  }

  return tag
}

export function checkPublish({
  version,
  tag,
  branch,
  currentLatest,
  exists,
  dirty,
  buildCommit,
  head,
}) {
  const reasons = []

  if (!SEMVER.test(version ?? '')) {
    reasons.push(`"${version}" is not an explicit semver version`)

    return reasons
  }

  const prerelease = Boolean(version.match(SEMVER)[4])

  if (dirty) {
    reasons.push('the git working tree is dirty')
  }

  if (buildCommit !== head) {
    reasons.push(`the build is from ${buildCommit}, not HEAD (${head})`)
  }

  if (exists) {
    reasons.push(`version ${version} is already on npm`)
  }

  if (tag === 'latest') {
    if (prerelease) {
      reasons.push(
        `prerelease ${version} cannot go to latest (use --tag alpha)`,
      )
    }

    if (branch !== 'master') {
      reasons.push(`latest can only move from master (on ${branch})`)
    }

    if (
      currentLatest &&
      SEMVER.test(currentLatest) &&
      compareVersions(version, currentLatest) < 0
    ) {
      reasons.push(
        `latest would move backwards (${currentLatest} -> ${version})`,
      )
    }
  }

  return reasons
}

const git = (...args) =>
  execFileSync('git', args, { cwd: PROTO_ROOT, encoding: 'utf8' }).trim()

function npmView(spec, field) {
  try {
    return (
      execFileSync('npm', ['view', spec, field], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim() || null
    )
  } catch (error) {
    if (/\bE404\b/.test(error.stderr ?? '')) {
      return null
    }

    throw new Error(
      `npm view ${spec} ${field} failed:\n${error.stderr ?? error.message}`,
    )
  }
}

function refuseIf(reasons) {
  if (reasons.length) {
    console.error(`refusing to publish:\n- ${reasons.join('\n- ')}`)
    process.exit(1)
  }
}

const USAGE = 'usage: publish.mjs <pkg> [version] [--tag alpha <version>]'

export function nextPatch(latest) {
  const [major, minor, patch] = latest.match(SEMVER).slice(1, 4)

  return `${major}.${minor}.${Number(patch) + 1}`
}

export function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      tag: { type: 'string', default: 'latest' },
    },
    allowPositionals: true,
    strict: true,
  })

  const [name, version] = positionals
  const tag = normalizeTag(values.tag)

  if (positionals.length < 1 || positionals.length > 2) {
    throw new Error(USAGE)
  }

  if (!version && tag !== 'latest') {
    throw new Error(`--tag ${tag} needs a version (e.g. 1.22.0-alpha.0)`)
  }

  return { name, version, tag }
}

async function main(args) {
  let cli

  try {
    cli = parseCli(args)
  } catch (error) {
    console.error(
      error.message === USAGE ? USAGE : `${error.message}\n${USAGE}`,
    )
    process.exit(1)
  }

  const { name, tag } = cli
  const pkg = findPackage(name)
  let { version } = cli

  if (!version) {
    const latest = npmView(pkg.npmName, 'dist-tags.latest')

    refuseIf(
      latest ? [] : [`${pkg.npmName} isn't on npm yet: give its first version`],
    )
    version = nextPatch(latest)
    console.log(`version ${version} (latest is ${latest})`)
  }

  const outDir = join(PROTO_ROOT, pkg.dir, 'proto-ts')
  const state = () => ({
    version,
    tag,
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    head: git('rev-parse', 'HEAD'),
    dirty: git('status', '--porcelain') !== '',
    exists: npmView(`${pkg.npmName}@${version}`, 'version') !== null,
    currentLatest: npmView(pkg.npmName, 'dist-tags.latest'),
  })

  refuseIf(checkPublish({ ...state(), buildCommit: git('rev-parse', 'HEAD') }))

  await buildPackage(pkg)

  const manifest = JSON.parse(
    readFileSync(join(outDir, 'package.json'), 'utf8'),
  )

  writeFileSync(
    join(outDir, 'package.json'),
    JSON.stringify({ ...manifest, version }, null, 2) + '\n',
  )

  refuseIf(
    checkPublish({ ...state(), buildCommit: manifest.injective.build.commit }),
  )
  execFileSync('npm', ['publish', outDir, '--tag', tag], { stdio: 'inherit' })
  console.log(`published ${pkg.npmName}@${version} (${tag})`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2))
}
