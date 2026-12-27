// Publishes every non-private workspace package to npm and records one result per package.
// Configured through env vars: DIST_TAG (npm dist-tag), MODE (publish_release or
// direct_publish, only used for the recovery hint). Run from the repo root.
//
// - In publish_release mode, versions already on npm are skipped, so "re-run failed jobs"
//   publishes only what is missing. Canary/beta never skip (a duplicate version fails loudly).
// - Everything is packed before anything is published, so a pack failure leaves npm untouched.
// - Writes pnpm-publish-summary.json (read by etc/slack.cjs) and a markdown table to
//   $GITHUB_STEP_SUMMARY before exiting, then exits 1 if any package did not publish.
//   pnpm pack resolves catalog: dependencies; npm publish handles OIDC authentication.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const SUMMARY_PATH = './pnpm-publish-summary.json'
const { DIST_TAG, MODE, GITHUB_STEP_SUMMARY } = process.env

const STATUS = {
  skipped: { label: 'skipped', published: true },
  published: { label: 'published', published: true },
  packFailed: { label: '**FAILED** (pack)', published: false },
  noTarball: { label: '**FAILED** (no tarball)', published: false },
  failed: { label: '**FAILED**', published: false },
  notPublished: {
    label: '**NOT PUBLISHED** (another package failed to pack)',
    published: false,
  },
}

const run = (cmd, args, options = {}) =>
  spawnSync(cmd, args, { stdio: 'inherit', ...options }).status === 0

const subdirs = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(dir, entry.name))
        .sort()
    : []

const findPackages = () =>
  [...subdirs('packages'), ...subdirs('packages/wallets')]
    .filter((dir) => fs.existsSync(path.join(dir, 'package.json')))
    .map((dir) => ({
      dir,
      manifest: JSON.parse(
        fs.readFileSync(path.join(dir, 'package.json'), 'utf8'),
      ),
    }))
    .filter(({ manifest }) => !manifest.private)
    .map(({ dir, manifest: { name, version } }) => ({
      dir,
      name,
      version,
      tarball: `${name.replace('@', '').replace('/', '-')}-${version}.tgz`,
    }))

const results = []
const record = (pkg, status) => results.push({ ...pkg, status })

function packAll(packages) {
  const toPublish = []

  for (const pkg of packages) {
    const entry = `${pkg.name}@${pkg.version}`

    // Only publish_release supports re-runs. For canary/beta an existing version may come
    // from another branch, so let npm publish fail loudly instead of skipping it.
    if (
      MODE === 'publish_release' &&
      run('npm', ['view', entry, 'version'], { stdio: 'ignore' })
    ) {
      console.log(`⏭️ ${entry} already on npm, skipping`)
      record(pkg, STATUS.skipped)
    } else if (
      // pnpm resolves a relative destination against the package dir, so pass an absolute one
      !run('pnpm', [
        '--dir',
        pkg.dir,
        'pack',
        '--pack-destination',
        process.cwd(),
      ])
    ) {
      console.log(`::warning::pnpm pack failed for ${entry}`)
      record(pkg, STATUS.packFailed)
    } else if (!fs.existsSync(pkg.tarball)) {
      console.log(`::warning::No tarball found for ${entry}`)
      record(pkg, STATUS.noTarball)
    } else {
      toPublish.push(pkg)
    }
  }

  return toPublish
}

function publishAll(toPublish) {
  const packFailed = results.some((result) => !result.status.published)

  for (const pkg of toPublish) {
    if (packFailed) {
      record(pkg, STATUS.notPublished)
    } else {
      console.log(`📦 Publishing ${pkg.name}@${pkg.version}`)
      record(
        pkg,
        run('npm', [
          'publish',
          pkg.tarball,
          '--access',
          'public',
          '--tag',
          DIST_TAG,
          '--provenance',
        ])
          ? STATUS.published
          : STATUS.failed,
      )
    }

    fs.rmSync(pkg.tarball, { force: true })
  }

  if (packFailed) {
    console.log(
      '::warning::Not publishing anything: packing failed, npm is untouched.',
    )
  }
}

function writeReports() {
  const toEntry = ({ name, version }) => ({ name, version })

  fs.writeFileSync(
    SUMMARY_PATH,
    JSON.stringify({
      publishedPackages: results
        .filter((result) => result.status.published)
        .map(toEntry),
      failedPackages: results
        .filter((result) => !result.status.published)
        .map(toEntry),
    }),
  )

  if (GITHUB_STEP_SUMMARY) {
    const rows = results.map(
      ({ name, version, status }) =>
        `| ${name} | ${version} | ${status.label} |`,
    )

    fs.appendFileSync(
      GITHUB_STEP_SUMMARY,
      [
        '### npm publish',
        '| Package | Version | Result |',
        '| --- | --- | --- |',
        ...rows,
        '',
      ].join('\n'),
    )
  }
}

function main() {
  publishAll(packAll(findPackages()))

  // Written before any exit so the Slack step can read them.
  writeReports()

  const failed = results.filter((result) => !result.status.published)

  if (failed.length === 0) {
    console.log(`✅ ${results.length} packages published or already on npm`)

    return
  }

  const hint =
    MODE === 'publish_release'
      ? "Re-run failed jobs after a few minutes (npm 'Validating' window); packages already on npm are skipped. Only re-run the most recent release run: re-running an older one after a newer release can move the latest tag backwards."
      : 'Push a new canary/beta commit (a re-run would re-bump the version and its push would conflict).'

  console.log(
    `::error::Failed to publish: ${failed
      .map((pkg) => `${pkg.name}@${pkg.version}`)
      .join(' ')}. ${hint}`,
  )
  process.exitCode = 1
}

main()
