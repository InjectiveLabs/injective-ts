#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packagesFromArgs } from '../packages.mjs'
import {
  PROTO_ROOT,
  buildPackage,
  configDigest,
  generatedDigest,
  stubDigests,
  toolVersions,
  walk,
} from './build.mjs'

const BIN = join(PROTO_ROOT, 'node_modules', '.bin')
const isProto = (file) => file.endsWith('.proto')

const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    ...options,
  }).trim()

// The only files the pipeline reads from a source: protos, buf's config (buf export resolves
// modules and dependencies from it) and injective-core's go.mod (the pin check).
const CHECKOUT = [
  '/go.mod',
  '**/*.proto',
  '**/buf.yaml',
  '**/buf.work.yaml',
  '**/buf.lock',
]

function clone(repo, tag, dir) {
  const git = (...args) =>
    run('git', ['-c', 'advice.detachedHead=false', ...args], { cwd: dir })

  run('git', [
    'clone',
    '--progress',
    '--depth',
    '1',
    '--filter=blob:none',
    '--no-checkout',
    '--single-branch',
    '-b',
    tag,
    `https://github.com/${repo}.git`,
    dir,
  ])
  git('sparse-checkout', 'set', '--no-cone', ...CHECKOUT)
  git('checkout', '--progress', 'HEAD')
}

export function parseGoMod(text) {
  const require = new Map()
  const replace = new Map()
  let block = null

  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim()

    if (!line) {
      continue
    }

    const open = line.match(/^(require|replace)\s*\($/)

    if (open) {
      block = open[1]
      continue
    }

    if (line === ')') {
      block = null
      continue
    }

    const single = line.match(/^(require|replace)\s+(.*)$/)
    const kind = single ? single[1] : block
    const body = single ? single[2] : line

    if (kind === 'require') {
      const [module, version] = body.split(/\s+/)

      require.set(module, version)
    } else if (kind === 'replace') {
      const [from, to] = body
        .split('=>')
        .map((side) => side.trim().split(/\s+/))

      // `module vX => …` applies only to that required version; `module => …` to any.
      replace.set(from[1] ? `${from[0]}@${from[1]}` : from[0], {
        path: to[0],
        version: to[1],
      })
    }
  }

  return {
    resolve: (module) =>
      replace.get(`${module}@${require.get(module)}`) ??
      replace.get(module) ?? { path: module, version: require.get(module) },
  }
}

/**
 * What go.mod must resolve a source's module to, derived from the repo and tag that generate
 * clones: a tag `<subdir>/<version>` (ics23, ibc-apps) names a module in that subdirectory, and
 * v2+ modules carry the major-version suffix.
 */
export function expectedGoPin({ repo, tag }) {
  const slash = tag.lastIndexOf('/')
  const subdir = slash < 0 ? '' : tag.slice(0, slash)
  const version = tag.slice(slash + 1)
  const major = Number(version.match(/^v(\d+)/)?.[1])

  return {
    path:
      `github.com/${repo}` +
      (subdir ? `/${subdir}` : '') +
      (major >= 2 ? `/v${major}` : ''),
    version,
  }
}

export function assertGoPins(sources, goModText) {
  const goMod = parseGoMod(goModText)
  const mismatches = sources
    .filter((source) => source.go)
    .map((source) => ({
      source,
      expected: expectedGoPin(source),
      actual: goMod.resolve(source.go.module),
    }))
    .filter(
      ({ expected, actual }) =>
        actual.path !== expected.path || actual.version !== expected.version,
    )
    .map(
      ({ source, expected, actual }) =>
        `${source.go.module}: packages.mjs clones ${source.repo}@${source.tag} (${expected.path} ${expected.version}), go.mod has ${actual.path} ${actual.version}`,
    )

  if (mismatches.length) {
    throw new Error(
      `core pins do not match injective-core's go.mod:\n  ${mismatches.join('\n  ')}`,
    )
  }
}

function mergeTree(from, to, tree, label, owners, overwrites) {
  for (const file of walk(from, isProto)) {
    const rel = join(relative(tree, to), relative(from, file))
    const dest = join(tree, rel)

    if (
      existsSync(dest) &&
      readFileSync(dest, 'utf8') !== readFileSync(file, 'utf8')
    ) {
      overwrites.push({ file: rel, previous: owners.get(rel), by: label })
    }

    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(file, dest)
    owners.set(rel, label)
  }
}

function cloneCommit(repo, commit, dir) {
  const git = (...args) =>
    run('git', ['-c', 'advice.detachedHead=false', ...args], { cwd: dir })

  mkdirSync(dir, { recursive: true })
  git('init', '--quiet')
  git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
  git('sparse-checkout', 'set', '--no-cone', ...CHECKOUT)
  git('fetch', '--depth', '1', '--filter=blob:none', 'origin', commit)
  git('checkout', '--quiet', 'FETCH_HEAD')
}

/**
 * Generates a package's legacy modules in their own protoc run: the legacy protos come first on
 * the proto path, and the main tree only supplies what they import (gogoproto, google/protobuf).
 * protobuf-ts also emits the well-known types they use, so the run writes to its own directory and
 * only `to/**` is copied into the generated output. Fails if a legacy proto has the same path as a
 * main source, or if the main output already has anything under `to/`.
 */
export function generateLegacy(pkg, work, tree, mainFiles, out) {
  const { repo, commit, from, to } = pkg.legacy
  const checkout = join(work, 'legacy')
  const legacyTree = join(work, 'legacy-tree')

  console.log(`${pkg.dir}: cloning ${repo}@${commit} (legacy ${to}/*)`)
  cloneCommit(repo, commit, checkout)
  cpSync(join(checkout, from), join(legacyTree, to), { recursive: true })

  const files = walk(legacyTree, isProto)
    .map((file) => relative(legacyTree, file))
    .sort()
  const clashes = files.filter((file) => mainFiles.includes(file))
  const legacyOut = join(work, 'legacy-out')

  mkdirSync(legacyOut)

  if (clashes.length || existsSync(join(out, to))) {
    throw new Error(
      `${pkg.dir}: legacy protos clash with the main sources: ${clashes.join(', ') || `${to}/ already generated`}`,
    )
  }

  run(
    join(BIN, 'protoc'),
    [
      `--proto_path=${legacyTree}`,
      `--proto_path=${tree}`,
      `--plugin=protoc-gen-ts=${join(BIN, 'protoc-gen-ts')}`,
      `--ts_out=${legacyOut}`,
      '--ts_opt=add_pb_suffix',
      ...files,
    ],
    { cwd: legacyTree },
  )
  cpSync(join(legacyOut, to), join(out, to), { recursive: true })
  console.log(`${pkg.dir}: generated ${files.length} legacy protos (${to}/*)`)

  return {
    repo,
    commit: run('git', ['rev-parse', 'HEAD'], { cwd: checkout }),
    files: files.length,
  }
}

export function generate(pkg) {
  const pkgDir = join(PROTO_ROOT, pkg.dir)
  const work = mkdtempSync(join(tmpdir(), `proto-gen-${pkg.dir}-`))
  const tree = join(work, 'tree')
  const sources = []
  const overwrites = []
  const owners = new Map()

  mkdirSync(tree)

  try {
    for (const [index, source] of pkg.sources.entries()) {
      if (source.kind === 'stub') {
        mergeTree(
          join(PROTO_ROOT, 'stubs', dirname(source.from)),
          join(tree, dirname(source.to)),
          tree,
          'stub',
          owners,
          overwrites,
        )
        continue
      }

      const label = `${source.repo}@${source.tag}`
      const checkout = join(work, `source-${index}`)

      console.log(`${pkg.dir}: cloning ${label}`)
      clone(source.repo, source.tag, checkout)
      sources.push({
        repo: source.repo,
        tag: source.tag,
        commit: run('git', ['rev-parse', 'HEAD'], { cwd: checkout }),
      })

      if (source.repo === 'InjectiveLabs/injective-core') {
        assertGoPins(
          pkg.sources,
          readFileSync(join(checkout, 'go.mod'), 'utf8'),
        )
        console.log(`${pkg.dir}: core pins match injective-core go.mod`)

        if (existsSync(join(checkout, 'proto', 'osmosis'))) {
          console.log(
            `${pkg.dir}: note: injective-core proto/osmosis is not copied (as before)`,
          )
        }
      }

      if (source.kind === 'tree') {
        mergeTree(
          join(checkout, source.from),
          join(tree, source.to),
          tree,
          label,
          owners,
          overwrites,
        )
      } else if (source.kind === 'buf') {
        const out = join(work, `export-${index}`)

        run(
          join(BIN, 'buf'),
          [
            'export',
            '.',
            '--output',
            out,
            ...(source.excludeImports ? ['--exclude-imports'] : []),
            ...(source.bufPath ? ['--path', source.bufPath] : []),
          ],
          { cwd: checkout },
        )
        mergeTree(out, tree, tree, label, owners, overwrites)
      } else if (source.kind === 'flat') {
        const seen = new Map()

        for (const dir of source.dirs) {
          for (const file of walk(join(checkout, dir), isProto)) {
            const name = basename(file)

            if (seen.has(name) || owners.has(name)) {
              throw new Error(
                `${pkg.dir}: basename collision on ${name} (${seen.get(name) ?? owners.get(name)} and ${relative(checkout, file)})`,
              )
            }

            seen.set(name, relative(checkout, file))
            copyFileSync(file, join(tree, name))
            owners.set(name, label)
          }
        }
      } else if (source.kind === 'file') {
        const dest = join(tree, source.to)
        const file = join(checkout, source.from)

        if (
          existsSync(dest) &&
          readFileSync(dest, 'utf8') !== readFileSync(file, 'utf8')
        ) {
          overwrites.push({
            file: source.to,
            previous: owners.get(source.to),
            by: label,
          })
        }

        mkdirSync(dirname(dest), { recursive: true })
        copyFileSync(file, dest)
        owners.set(source.to, label)
      } else {
        throw new Error(`unknown source kind ${source.kind}`)
      }
    }

    for (const overwrite of overwrites) {
      console.log(
        `${pkg.dir}: overwritten ${overwrite.file} (${overwrite.previous} -> ${overwrite.by})`,
      )
    }

    const files = walk(tree, isProto)
      .map((file) => relative(tree, file))
      .sort()
    const out = join(pkgDir, 'src', 'generated')

    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    run(
      join(BIN, 'protoc'),
      [
        `--proto_path=${tree}`,
        `--plugin=protoc-gen-ts=${join(BIN, 'protoc-gen-ts')}`,
        `--ts_out=${out}`,
        '--ts_opt=add_pb_suffix',
        ...files,
      ],
      { cwd: tree },
    )

    const legacy = pkg.legacy
      ? generateLegacy(pkg, work, tree, files, out)
      : undefined
    const manifest = {
      sources,
      ...(legacy && { legacy }),
      stubs: stubDigests(pkg),
      config: configDigest(pkg),
      tools: toolVersions(),
      content: generatedDigest(out),
      protoFiles: files.length,
      overwrites,
    }

    writeFileSync(
      join(out, 'manifest.json'),
      JSON.stringify(manifest, null, 2) + '\n',
    )
    console.log(
      `${pkg.dir}: generated ${files.length} protos into ${relative(PROTO_ROOT, out)} (${overwrites.length} overwrites logged)`,
    )
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const pkg of packagesFromArgs(process.argv.slice(2))) {
    generate(pkg)
    await buildPackage(pkg)
  }
}
