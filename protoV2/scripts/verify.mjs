#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'
import ts from 'typescript'
import { packagesFromArgs } from '../packages.mjs'
import { PROTO_ROOT, buildJs, transformTree, walk } from './build.mjs'
import { transformGenerated } from './transform.mjs'

const REPO = join(PROTO_ROOT, '..')
const SDK = join(REPO, 'packages', 'sdk-ts')
const TSC = join(PROTO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })

const normalize = async (code) =>
  (
    await esbuild.transform(code, {
      format: 'esm',
      target: 'esnext',
      legalComments: 'none',
    })
  ).code.replaceAll('/* @__PURE__ */ ', '')

function exportNames(code) {
  const source = ts.createSourceFile(
    'index.js',
    code,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  )
  const names = []

  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement)) {
      continue
    }

    if (
      statement.exportClause &&
      ts.isNamespaceExport(statement.exportClause)
    ) {
      names.push(statement.exportClause.name.text)
    } else if (statement.exportClause) {
      names.push(...statement.exportClause.elements.map((e) => e.name.text))
    }
  }

  return names.sort()
}

function declaredExports(code) {
  const source = ts.createSourceFile(
    'm.ts',
    code,
    ts.ScriptTarget.Latest,
    false,
  )
  const names = new Map()

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const target = statement.moduleSpecifier?.text

      if (
        statement.exportClause &&
        ts.isNamespaceExport(statement.exportClause)
      ) {
        names.set(statement.exportClause.name.text, target)
      } else if (statement.exportClause) {
        statement.exportClause.elements.forEach((e) =>
          names.set(e.name.text, target),
        )
      }
    } else if (
      ts.canHaveModifiers(statement) &&
      ts
        .getModifiers(statement)
        ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (ts.isVariableStatement(statement)) {
        statement.declarationList.declarations.forEach((d) =>
          names.set(d.name.getText(source), undefined),
        )
      } else if (statement.name) {
        names.set(statement.name.text, undefined)
      }
    }
  }

  return names
}

export function packCandidate(spec, dir) {
  const file = run('npm', ['pack', spec, '--silent', '--pack-destination', dir])
    .trim()
    .split('\n')
    .pop()

  return join(dir, file)
}

function compatChecks(pkg, { tarball, version }, candidate, fail) {
  const read = (root, rel) => readFileSync(join(root, rel), 'utf8')
  const problems = []
  const modules = walk(join(tarball, 'generated'), (f) =>
    f.endsWith('.js'),
  ).map((f) => relative(tarball, f).replace(/\.js$/, ''))

  for (const mod of modules) {
    if (
      !existsSync(join(candidate, `${mod}.js`)) ||
      !existsSync(join(candidate, `${mod}.d.ts`))
    ) {
      problems.push(`${mod}: missing`)
      continue
    }

    const before = declaredExports(read(tarball, `${mod}.d.ts`))
    const after = declaredExports(read(candidate, `${mod}.d.ts`))
    const lost = [...before.keys()].filter((name) => !after.has(name))

    if (lost.length) {
      problems.push(`${mod}: no longer exports ${lost.join(', ')}`)
    }
  }

  const rootBefore = declaredExports(read(tarball, 'index.d.ts'))
  const rootAfter = declaredExports(read(candidate, 'index.d.ts'))
  const rootLost = [...rootBefore]
    .filter(([name]) => !rootAfter.has(name))
    .filter(
      ([, target]) =>
        !target ||
        existsSync(join(tarball, `${target.replace(/\.js$/, '')}.js`)),
    )
    .map(([name]) => name)

  if (rootLost.length) {
    problems.push(`index: no longer exports ${rootLost.join(', ')}`)
  }

  if (problems.length) {
    fail(
      `packed candidate is not compatible with ${pkg.npmName}@${version}:\n    ${problems.slice(0, 60).join('\n    ')}`,
    )
  } else {
    console.log(
      `  packed candidate vs ${version}: all ${modules.length} modules and their exports still ship; root exports kept`,
    )
  }
}

const stable = (value) =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, stable(value[key])]),
        )
      : value

const typeRef = (info) =>
  info.kind === 'enum'
    ? info.T()[0]
    : info.kind === 'message'
      ? info.T().typeName
      : info.T

export function schemaOf(mod) {
  const schema = new Map()
  const add = (id, value) => schema.set(id, JSON.stringify(stable(value)) ?? '')

  for (const [name, value] of Object.entries(mod)) {
    if (Array.isArray(value?.fields)) {
      add(value.typeName, value.options)

      for (const field of value.fields) {
        add(`${value.typeName}.${field.name} (${field.no})`, {
          ...field,
          T: typeRef(field),
          V: field.V && { ...field.V, T: typeRef(field.V) },
        })
      }
    } else if (Array.isArray(value?.methods)) {
      add(value.typeName, value.options)

      for (const { service, I, O, ...method } of value.methods) {
        add(`${value.typeName}/${method.name}`, {
          ...method,
          I: I.typeName,
          O: O.typeName,
        })
      }
    } else if (value && typeof value === 'object') {
      for (const [key, number] of Object.entries(value)) {
        if (typeof number === 'number') {
          add(`${name}.${key}`, number)
        }
      }
    }
  }

  return schema
}

export function schemaDiff(before, after) {
  const ids = (map) => [...map.keys()]

  return {
    removed: ids(before).filter((id) => !after.has(id)),
    changed: ids(before).filter(
      (id) => after.has(id) && after.get(id) !== before.get(id),
    ),
    added: ids(after).filter((id) => !before.has(id)),
  }
}

async function schemaChecks(published, candidate, version, fail) {
  const diff = { removed: [], changed: [], added: [] }

  symlinkSync(
    join(PROTO_ROOT, 'node_modules'),
    join(published, 'node_modules'),
    'dir',
  )

  if (!existsSync(join(published, 'package.json'))) {
    writeFileSync(join(published, 'package.json'), '{"type":"module"}\n')
  }

  for (const file of walk(join(published, 'generated'), (f) =>
    f.endsWith('_pb.js'),
  )) {
    const rel = relative(published, file)

    if (!existsSync(join(candidate, rel))) {
      continue
    }

    const result = schemaDiff(
      schemaOf(await import(pathToFileURL(file).href)),
      schemaOf(await import(pathToFileURL(join(candidate, rel)).href)),
    )

    for (const key of Object.keys(diff)) {
      diff[key].push(...result[key])
    }
  }

  if (diff.removed.length || diff.changed.length) {
    fail(
      `schema changed since ${version}:\n    ${[
        ...diff.removed.map((id) => `removed ${id}`),
        ...diff.changed.map((id) => `changed ${id}`),
      ]
        .slice(0, 60)
        .join('\n    ')}`,
    )
  } else {
    console.log(`  schema vs ${version}: nothing removed or changed`)
  }

  if (diff.added.length) {
    console.log(
      `  schema additions (${diff.added.length}): ${diff.added.slice(0, 20).join(', ')}${diff.added.length > 20 ? ', …' : ''}`,
    )
  }
}

function sdkPin(npmName) {
  const pkg = JSON.parse(readFileSync(join(SDK, 'package.json'), 'utf8'))

  return pkg.dependencies[npmName]
}

function fetchTarball(npmName, version, work) {
  const archive = packCandidate(`${npmName}@${version}`, work)

  mkdirSync(join(work, 'tarball'))
  run('tar', ['xzf', archive, '-C', join(work, 'tarball')])

  const root = join(work, 'tarball', 'package')

  // mito 1.17.x ships everything under esm/.
  return existsSync(join(root, 'esm', 'generated')) ? join(root, 'esm') : root
}

async function proof(pkg, { tarball, version }, work, failures) {
  const manifest = join(tarball, 'package.json')

  if (
    existsSync(manifest) &&
    JSON.parse(readFileSync(manifest, 'utf8')).injective?.build
  ) {
    console.log(
      `  ${pkg.npmName}@${version} was built by this pipeline: no equivalence proof; the source report compares declarations`,
    )

    return null
  }

  const src = join(work, 'src')
  const out = join(work, 'out')

  cpSync(join(tarball, 'generated'), join(src, 'generated'), {
    recursive: true,
    filter: (file) => !file.endsWith('.js'),
  })

  for (const file of walk(join(src, 'generated'), (f) => f.endsWith('.d.ts'))) {
    renameSync(file, file.replace(/\.d\.ts$/, '.ts'))
  }

  cpSync(join(tarball, 'index.d.ts'), join(src, 'index.ts'))

  const counts = transformTree(src)

  await buildJs(src, out)

  let same = 0
  const different = []

  for (const file of walk(tarball, (f) => f.endsWith('.js'))) {
    const rel = relative(tarball, file)
    const ours = join(out, rel)

    if (!existsSync(ours)) {
      different.push(`${rel} (not rebuilt)`)
      continue
    }

    const [a, b] = [readFileSync(file, 'utf8'), readFileSync(ours, 'utf8')]

    if ((await normalize(a)) === (await normalize(b))) {
      same++
    } else if (
      rel === 'index.js' &&
      JSON.stringify(exportNames(a)) === JSON.stringify(exportNames(b))
    ) {
      same++
      console.log(
        `  index.js prints differently; its ${exportNames(a).length} export names match`,
      )
    } else {
      different.push(rel)
    }
  }

  console.log(
    `  proof vs ${pkg.npmName}@${version}: ${same} files equivalent, ${different.length} different ` +
      `(transform: ${counts.files} files, +${counts.imports} .js, +${counts.pure} PURE)`,
  )

  if (different.length) {
    failures.push(
      `${pkg.dir}: proof found differences:\n    ${different.slice(0, 10).join('\n    ')}`,
    )
  }

  return { tarball, src, out, version }
}

function tarballChecks(pkg, proofResult, generated, built, fail) {
  const unchangedClient = walk(join(proofResult.src, 'generated'), (f) =>
    f.endsWith('_pb.client.ts'),
  ).find((file) => {
    const local = join(
      generated,
      relative(join(proofResult.src, 'generated'), file),
    )

    return (
      existsSync(local) &&
      readFileSync(local, 'utf8') === readFileSync(file, 'utf8')
    )
  })

  if (unchangedClient) {
    const rel = relative(proofResult.src, unchangedClient).replace(
      /\.ts$/,
      '.js',
    )

    if (
      readFileSync(join(built, rel), 'utf8') !==
      readFileSync(join(proofResult.tarball, rel), 'utf8')
    ) {
      fail(`real build ${rel} is not byte-identical to the tarball's`)
    } else {
      console.log(`  real build ${rel}: byte-identical to the tarball`)
    }
  }

  writeSourceReport(
    pkg,
    proofResult.version,
    join(proofResult.src, 'generated'),
    generated,
    '.ts',
    (code, file) => transformGenerated(code, file).code,
  )
}

export function writeSourceReport(
  pkg,
  version,
  before,
  after,
  extension,
  normalize = (code) => code,
) {
  const pkgDir = join(PROTO_ROOT, pkg.dir)
  const list = (dir) =>
    walk(dir, (f) => f.endsWith(extension)).map((f) => relative(dir, f))
  const oldFiles = list(before)
  const newFiles = list(after)
  const removed = oldFiles.filter((f) => !newFiles.includes(f))
  const added = newFiles.filter((f) => !oldFiles.includes(f))
  const changed = newFiles.filter(
    (f) =>
      oldFiles.includes(f) &&
      readFileSync(join(before, f), 'utf8') !==
        normalize(readFileSync(join(after, f), 'utf8'), f),
  )
  let diff = ''

  try {
    run('diff', ['-ru', '-x', 'manifest.json', '-x', '*.js', before, after])
  } catch (error) {
    diff = error.stdout ?? ''
  }

  writeFileSync(
    join(pkgDir, 'verify-report.txt'),
    `Source changes vs ${pkg.npmName}@${version} (${extension} files)\n\n` +
      `removed (${removed.length}):\n${removed.map((f) => `  ${f}`).join('\n')}\n\n` +
      `added (${added.length}):\n${added.map((f) => `  ${f}`).join('\n')}\n\n` +
      `changed (${changed.length}):\n${changed.map((f) => `  ${f}`).join('\n')}\n\n` +
      diff.replaceAll(before, '<published>').replaceAll(after, '<local>'),
  )
  console.log(
    `  source changes vs ${version}: ${removed.length} removed, ${added.length} added, ` +
      `${changed.length} changed (${relative(REPO, join(pkgDir, 'verify-report.txt'))})`,
  )
}

async function localChecks(
  pkg,
  proofResult,
  published,
  failures,
  candidateTarball,
) {
  const pkgDir = join(PROTO_ROOT, pkg.dir)
  const built = join(pkgDir, 'proto-ts')
  const generated = join(pkgDir, 'src', 'generated')
  const fail = (message) => failures.push(`${pkg.dir}: ${message}`)

  if (!existsSync(join(built, 'package.json')) || !existsSync(generated)) {
    fail(
      `no local build (${relative(REPO, built)}): run protos:generate (or use --proof-only)`,
    )

    return false
  }

  // Every check below, sdk-ts's included, runs on the packed archive, extracted next to the
  // build so its @protobuf-ts imports resolve. Publish passes the archive it will upload.
  const extractDir = mkdtempSync(join(pkgDir, '.candidate-'))
  const candidate = join(extractDir, 'package')
  const consumer = join(extractDir, 'consumer')

  run('tar', [
    'xzf',
    candidateTarball ?? packCandidate(built, extractDir),
    '-C',
    extractDir,
  ])

  const installed = join(consumer, 'node_modules', pkg.npmName)

  mkdirSync(dirname(installed), { recursive: true })
  symlinkSync(candidate, installed, 'dir')
  writeFileSync(join(consumer, 'index.js'), '')

  const before = failures.length

  candidateChecks(pkg, proofResult, published, generated, candidate, fail)
  await schemaChecks(
    proofResult?.out ?? published.tarball,
    candidate,
    published.version,
    fail,
  )

  return {
    extractDir,
    candidate,
    consumer,
    ok: failures.length === before,
  }
}

function candidateChecks(
  pkg,
  proofResult,
  published,
  generated,
  candidate,
  fail,
) {
  if (proofResult) {
    tarballChecks(pkg, proofResult, generated, candidate, fail)
  } else {
    writeSourceReport(
      pkg,
      published.version,
      join(published.tarball, 'generated'),
      join(candidate, 'generated'),
      '.d.ts',
    )
  }

  compatChecks(pkg, published, candidate, fail)

  const sdkFiles = walk(
    join(SDK, 'src'),
    (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'),
  )
  const pattern = new RegExp(
    `${pkg.npmName.replace(/[/.-]/g, '\\$&')}/generated/([\\w/.-]+?)['"]`,
    'g',
  )
  const subpaths = new Set(
    sdkFiles.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(pattern)].map((m) => m[1]),
    ),
  )
  const missingSubpaths = [...subpaths].filter(
    (p) =>
      !existsSync(join(candidate, 'generated', `${p}.js`)) ||
      !existsSync(join(candidate, 'generated', `${p}.d.ts`)),
  )

  if (missingSubpaths.length) {
    fail(
      `sdk-ts imports subpaths the build lacks:\n    ${missingSubpaths.join('\n    ')}`,
    )
  } else {
    console.log(`  all ${subpaths.size} subpaths sdk-ts imports exist`)
  }

  for (const marker of pkg.markers) {
    if (!existsSync(join(candidate, 'generated', `${marker}.js`))) {
      fail(`marker generated/${marker}.js is missing`)
    }
  }

  for (const marker of pkg.forbidden ?? []) {
    if (existsSync(join(candidate, 'generated', `${marker}.js`))) {
      fail(`generated/${marker}.js must not be in this package`)
    }
  }

  const jsFiles = [
    join(candidate, 'index.js'),
    ...walk(join(candidate, 'generated'), (f) => f.endsWith('.js')),
  ]

  try {
    run(process.execPath, [
      '--input-type=module',
      '-e',
      `for (const f of ${JSON.stringify(jsFiles.map((f) => pathToFileURL(f).href))}) await import(f)`,
    ])
    console.log(`  node smoke: imported ${jsFiles.length} files`)
  } catch (error) {
    fail(
      `node smoke test failed: ${String(error.stderr).split('\n').slice(0, 4).join(' ')}`,
    )
  }

  const dtsWork = mkdtempSync(join(tmpdir(), 'proto-dts-'))

  writeFileSync(
    join(dtsWork, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        noEmit: true,
        module: 'nodenext',
        moduleResolution: 'nodenext',
        target: 'es2020',
        // @protobuf-ts/runtime-rpc's declarations use AbortSignal.
        lib: ['es2020', 'dom'],
        strict: true,
        skipLibCheck: false,
        types: [],
      },
      files: walk(candidate, (f) => f.endsWith('.d.ts')),
    }),
  )

  try {
    run(process.execPath, [TSC, '-p', join(dtsWork, 'tsconfig.json')])
    console.log('  declaration check (nodenext, skipLibCheck false): clean')
  } catch (error) {
    fail(
      `declaration check failed:\n${String(error.stdout).split('\n').slice(0, 10).join('\n')}`,
    )
  } finally {
    rmSync(dtsWork, { recursive: true, force: true })
  }

  for (const [label, args] of [
    ['publint', ['dlx', 'publint@0.3', '--strict', candidate]],
    [
      'attw',
      [
        'dlx',
        '@arethetypeswrong/cli@0.18',
        '--pack',
        candidate,
        '--profile',
        'esm-only',
        '--format',
        'ascii',
      ],
    ],
  ]) {
    try {
      run('pnpm', args, { cwd: PROTO_ROOT })
      console.log(`  ${label}: clean`)
    } catch (error) {
      fail(
        `${label} failed:\n${String(error.stdout || error.stderr)
          .split('\n')
          .slice(0, 15)
          .join('\n')}`,
      )
    }
  }
}

function sdkChecks(failures, local) {
  const fail = (message) => failures.push(`sdk-ts: ${message}`)
  const sdkTsconfig = JSON.parse(
    readFileSync(join(SDK, 'tsconfig.json'), 'utf8'),
  )
  const paths = { ...sdkTsconfig.compilerOptions.paths }

  for (const { pkg, candidate } of local) {
    paths[pkg.npmName] = [join(candidate, 'index.d.ts')]
    paths[`${pkg.npmName}/generated/*`] = [join(candidate, 'generated', '*')]
  }

  // Gitignored: `paths` replaces the parent's, so sdk-ts's own entries are restated.
  const protosTsconfig = join(SDK, 'tsconfig.protos.json')

  writeFileSync(
    protosTsconfig,
    JSON.stringify(
      { extends: './tsconfig.json', compilerOptions: { paths } },
      null,
      2,
    ) + '\n',
  )

  try {
    run(
      process.execPath,
      [
        join(REPO, 'node_modules', 'typescript', 'bin', 'tsc'),
        '-p',
        protosTsconfig,
        '--noEmit',
      ],
      {
        cwd: SDK,
      },
    )
    console.log('sdk-ts type-check against the local protos: clean')
  } catch (error) {
    fail(
      `type-check against the local protos failed:\n${String(error.stdout).split('\n').slice(0, 20).join('\n')}`,
    )
  }

  try {
    const out = run(
      join(REPO, 'node_modules', '.bin', 'vitest'),
      [
        'run',
        '--config',
        'vitest.protos.config.ts',
        'etc/proto-golden.spec.mjs',
        'packages/sdk-ts',
      ],
      {
        cwd: REPO,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NO_COLOR: '1',
          PROTOS_CANDIDATES: JSON.stringify(
            Object.fromEntries(
              local.map(({ pkg, consumer }) => [pkg.npmName, consumer]),
            ),
          ),
        },
      },
    )
    const summary = (name) =>
      out
        .split('\n')
        .find((l) => l.trim().startsWith(name))
        ?.trim()

    console.log(
      `golden spec and sdk-ts unit suite against the local protos: ${summary('Test Files')}; ${summary('Tests')}`,
    )
  } catch (error) {
    const out = `${error.stdout ?? ''}\n${error.stderr ?? ''}`
    const failures = out
      .split('\n')
      .filter((l) => /^ FAIL |^ +(Test Files|Tests) /.test(l))
      .slice(0, 25)
      .join('\n    ')

    fail(`vitest against the local protos failed:\n    ${failures}`)
  }
}

export async function verify(
  packages,
  { proofOnly = false, skipSdk = false, candidates = {} } = {},
) {
  const failures = []
  const local = []
  const extracted = []
  let candidateFailed = false

  for (const pkg of packages) {
    console.log(`\n${pkg.dir} (${pkg.npmName})`)

    const work = mkdtempSync(join(tmpdir(), `proto-verify-${pkg.dir}-`))

    try {
      const version = sdkPin(pkg.npmName)
      const published = {
        version,
        tarball: fetchTarball(pkg.npmName, version, work),
      }
      const proofResult = await proof(pkg, published, work, failures)

      if (!proofOnly) {
        const checked = await localChecks(
          pkg,
          proofResult,
          published,
          failures,
          candidates[pkg.dir],
        )

        if (checked) {
          extracted.push(checked.extractDir)

          if (checked.ok) {
            local.push({ pkg, ...checked })
          } else {
            candidateFailed = true
          }
        }
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  try {
    if (!proofOnly && !skipSdk && candidateFailed) {
      console.log('\nsdk-ts checks skipped: candidate checks failed')
    } else if (!proofOnly && !skipSdk && local.length) {
      console.log('')
      sdkChecks(failures, local)
    }
  } finally {
    for (const dir of extracted) {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  return failures
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const failures = await verify(packagesFromArgs(args), {
    proofOnly: args.includes('--proof-only'),
    skipSdk: args.includes('--skip-sdk'),
  })

  if (failures.length) {
    console.error(`\nverify failed:\n- ${failures.join('\n- ')}`)
    process.exit(1)
  }

  console.log('\nverify passed')
}
