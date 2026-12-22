#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { findPackage } from '../packages.mjs'
import { PROTO_ROOT, buildPackage } from './build.mjs'
import { packCandidate, verify } from './verify.mjs'

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export function compareVersions(a, b) {
  const [pa, pb] = [a.match(SEMVER), b.match(SEMVER)]

  for (let i = 1; i <= 3; i++) {
    if (Number(pa[i]) !== Number(pb[i])) {
      return Number(pa[i]) - Number(pb[i])
    }
  }

  if (!pa[4] || !pb[4]) {
    return (pa[4] ? -1 : 0) - (pb[4] ? -1 : 0)
  }

  const [xa, xb] = [pa[4].split('.'), pb[4].split('.')]

  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined || xb[i] === undefined) {
      return xa[i] === undefined ? -1 : 1
    }

    const [na, nb] = [/^\d+$/.test(xa[i]), /^\d+$/.test(xb[i])]

    if (na && nb && Number(xa[i]) !== Number(xb[i])) {
      return Number(xa[i]) - Number(xb[i])
    }

    if (na !== nb) {
      return na ? -1 : 1
    }

    if (!na && xa[i] !== xb[i]) {
      return xa[i] < xb[i] ? -1 : 1
    }
  }

  return 0
}

/**
 * The dist-tag exactly as npm will apply it. npm trims the value, so ` latest ` would pass the
 * release rules as a non-latest tag and still move latest; normalise once and use the result for
 * both. A tag must start with a letter (npm rejects tags that read as semver ranges).
 */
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

const USAGE = 'usage: publish.mjs <pkg> <version> [--tag alpha]'

export function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { tag: { type: 'string', default: 'latest' } },
    allowPositionals: true,
    strict: true,
  })

  if (positionals.length !== 2) {
    throw new Error(USAGE)
  }

  const [name, version] = positionals

  return { name, version, tag: normalizeTag(values.tag) }
}

async function main(args) {
  let cli

  try {
    cli = parseCli(args)
  } catch (error) {
    console.error(error.message === USAGE ? USAGE : `${error.message}\n${USAGE}`)
    process.exit(1)
  }

  const { name, version, tag } = cli
  const pkg = findPackage(name)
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

  const packDir = mkdtempSync(join(tmpdir(), `proto-publish-${pkg.dir}-`))

  try {
    const tarball = packCandidate(outDir, packDir)
    const failures = await verify([pkg], { candidates: { [pkg.dir]: tarball } })

    refuseIf(failures.map((f) => `verify: ${f}`))
    refuseIf(
      checkPublish({
        ...state(),
        buildCommit: manifest.injective.build.commit,
      }),
    )
    execFileSync('tar', ['tzvf', tarball], { stdio: 'inherit' })
    execFileSync('npm', ['publish', tarball, '--tag', tag], {
      stdio: 'inherit',
    })
  } finally {
    rmSync(packDir, { recursive: true, force: true })
  }
  console.log(`published ${pkg.npmName}@${version} (${tag})`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2))
}
