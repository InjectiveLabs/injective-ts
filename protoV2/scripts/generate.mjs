#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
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
import { PROTO_ROOT, buildPackage, toolVersions, walk } from './build.mjs'

const BIN = join(PROTO_ROOT, 'node_modules', '.bin')
const isProto = (file) => file.endsWith('.proto')

const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    ...options,
  }).trim()

// The only files the pipeline reads from a source: protos, buf's config (buf export resolves
// modules and dependencies from it) and injective-core's go.mod (core's dependency tags).
const CHECKOUT = [
  '/go.mod',
  '**/*.proto',
  '**/buf.yaml',
  '**/buf.work.yaml',
  '**/buf.lock',
]

function clone(repo, ref, dir) {
  const git = (...args) =>
    run('git', ['-c', 'advice.detachedHead=false', ...args], { cwd: dir })

  mkdirSync(dir, { recursive: true })
  git('init', '--quiet')
  git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
  git('sparse-checkout', 'set', '--no-cone', ...CHECKOUT)
  git('fetch', '--depth', '1', '--filter=blob:none', 'origin', ref)
  git('checkout', '--quiet', 'FETCH_HEAD')

  return git('rev-parse', 'HEAD')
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
 * The repo and tag to clone for a Go module, from injective-core's go.mod: its replace line, else
 * its require line. `github.com/<owner>/<repo>[/<subdir>][/vN] <version>` is cloned from
 * `<owner>/<repo>` at `[<subdir>/]<version>`, the tag form ics23 and ibc-apps use for a module in a
 * subdirectory.
 */
export function goSource(goMod, module) {
  const { path, version } = goMod.resolve(module)

  if (!version) {
    throw new Error(
      `${module} is not in injective-core's go.mod: update its go.module in packages.mjs`,
    )
  }

  const [, owner, repo, ...subdir] = path.split('/')

  if (/^v\d+$/.test(subdir.at(-1))) {
    subdir.pop()
  }

  return { repo: `${owner}/${repo}`, ref: [...subdir, version].join('/') }
}

export function generate(pkg) {
  const pkgDir = join(PROTO_ROOT, pkg.dir)
  const work = mkdtempSync(join(tmpdir(), `proto-gen-${pkg.dir}-`))
  const tree = join(work, 'tree')
  const sources = []
  const owners = new Map()
  let goMod
  const place = (file, rel, label) => {
    const dest = join(tree, rel)

    if (
      existsSync(dest) &&
      readFileSync(dest, 'utf8') !== readFileSync(file, 'utf8')
    ) {
      console.log(
        `${pkg.dir}: overwritten ${rel} (${owners.get(rel)} -> ${label})`,
      )
    }

    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(file, dest)
    owners.set(rel, label)
  }
  const mergeTree = (from, to, label) => {
    for (const file of walk(from, isProto)) {
      place(file, join(to, relative(from, file)), label)
    }
  }

  mkdirSync(tree)

  try {
    for (const [index, source] of pkg.sources.entries()) {
      if (source.kind === 'stub') {
        mergeTree(
          join(PROTO_ROOT, 'stubs', dirname(source.from)),
          dirname(source.to),
          'stub',
        )
        continue
      }

      // A core dependency's repo and tag come from injective-core's go.mod (cloned first).
      const { repo, ref } = source.go
        ? goSource(goMod, source.go.module)
        : source
      const label = `${repo}@${ref}`
      const checkout = join(work, `source-${index}`)

      console.log(`${pkg.dir}: cloning ${label}`)
      sources.push({ repo, ref, commit: clone(repo, ref, checkout) })

      if (repo === 'InjectiveLabs/injective-core') {
        goMod = parseGoMod(readFileSync(join(checkout, 'go.mod'), 'utf8'))
      }

      if (source.kind === 'tree') {
        mergeTree(join(checkout, source.from), source.to, label)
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
        mergeTree(out, '', label)
      } else if (source.kind === 'flat') {
        for (const dir of source.dirs) {
          for (const file of walk(join(checkout, dir), isProto)) {
            const name = basename(file)

            if (owners.has(name)) {
              throw new Error(
                `${pkg.dir}: basename collision on ${name} (${relative(checkout, file)})`,
              )
            }

            place(file, name, label)
          }
        }
      } else if (source.kind === 'file') {
        place(join(checkout, source.from), source.to, label)
      } else {
        throw new Error(`unknown source kind ${source.kind}`)
      }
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

    const manifest = { sources, tools: toolVersions() }

    writeFileSync(
      join(out, 'manifest.json'),
      JSON.stringify(manifest, null, 2) + '\n',
    )
    console.log(
      `${pkg.dir}: generated ${files.length} protos into ${relative(PROTO_ROOT, out)}`,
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
