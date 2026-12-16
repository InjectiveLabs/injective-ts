#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import ts from 'typescript'
import { packagesFromArgs } from '../packages.mjs'
import { assertAnnotated, transformGenerated } from './transform.mjs'

export const PROTO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TSC = join(PROTO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

export function walk(dir, test) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)

      return statSync(path).isDirectory()
        ? walk(path, test)
        : test(path)
          ? [path]
          : []
    })
}

const isTs = (file) =>
  file.endsWith('.ts') &&
  !file.endsWith('.d.ts') &&
  !file.endsWith('index.template.ts')

export function transformTree(srcDir) {
  const totals = { files: 0, imports: 0, pure: 0 }

  for (const file of walk(join(srcDir, 'generated'), isTs)) {
    const { code, imports, pure } = transformGenerated(
      readFileSync(file, 'utf8'),
      file,
    )

    writeFileSync(file, code)
    totals.files++
    totals.imports += imports
    totals.pure += pure
  }

  return totals
}

export async function buildJs(srcDir, outDir) {
  const entryPoints = walk(srcDir, isTs)

  await esbuild.build({
    entryPoints,
    bundle: false,
    outbase: srcDir,
    outdir: outDir,
    format: 'esm',
    target: 'es2020',
    logLevel: 'warning',
    // Explicit: without it esbuild would pick up the repo's root tsconfig (ESNext) and switch
    // class fields to define semantics.
    tsconfigRaw: {
      compilerOptions: { target: 'ES2020', useDefineForClassFields: false },
    },
  })

  for (const file of walk(join(outDir, 'generated'), (f) =>
    f.endsWith('.js'),
  )) {
    assertAnnotated(readFileSync(file, 'utf8'), file, { js: true })
  }

  return entryPoints.length
}

export function buildTypes(srcDir, outDir) {
  const work = mkdtempSync(join(tmpdir(), 'proto-tsc-'))
  const config = join(work, 'tsconfig.json')

  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        declaration: true,
        emitDeclarationOnly: true,
        module: 'nodenext',
        moduleResolution: 'nodenext',
        target: 'es2020',
        lib: ['es2020'],
        strict: true,
        skipLibCheck: true,
        types: [],
        rootDir: srcDir,
        outDir,
      },
      files: walk(srcDir, isTs),
    }),
  )

  try {
    execFileSync(process.execPath, [TSC, '-p', config], { stdio: 'inherit' })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export function writeBarrel(pkgDir) {
  const template = readFileSync(
    join(pkgDir, 'src', 'index.template.ts'),
    'utf8',
  )
  const source = ts.createSourceFile(
    'index.ts',
    template,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  )
  const missing = source.statements
    .filter(
      (s) =>
        (ts.isExportDeclaration(s) || ts.isImportDeclaration(s)) &&
        s.moduleSpecifier,
    )
    .map((s) => s.moduleSpecifier.text.replace(/\.js$/, ''))
    .filter((spec) => !existsSync(join(pkgDir, 'src', `${spec}.ts`)))

  if (missing.length) {
    throw new Error(
      `index.template.ts references files that were not generated:\n  ${missing.join('\n  ')}`,
    )
  }

  writeFileSync(
    join(pkgDir, 'src', 'index.ts'),
    transformGenerated(template, 'index.template.ts').code,
  )
}

function gitHead() {
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: PROTO_ROOT,
    encoding: 'utf8',
  }).trim()
}

export function toolVersions() {
  const bin = join(PROTO_ROOT, 'node_modules', '.bin')
  const version = (tool) =>
    execFileSync(join(bin, tool), ['--version'], { encoding: 'utf8' }).trim()

  return {
    protoc: version('protoc').replace(/^libprotoc /, ''),
    plugin: JSON.parse(
      readFileSync(
        join(
          PROTO_ROOT,
          'node_modules',
          '@protobuf-ts',
          'plugin',
          'package.json',
        ),
        'utf8',
      ),
    ).version,
    buf: version('buf'),
  }
}

export function configDigest(pkg) {
  return createHash('sha256')
    .update(
      JSON.stringify({ sources: pkg.sources, legacy: pkg.legacy ?? null }),
    )
    .update(readFileSync(join(PROTO_ROOT, 'scripts', 'generate.mjs')))
    .digest('hex')
}

export function stubDigests(pkg) {
  const dirs = [
    ...new Set(
      pkg.sources
        .filter((source) => source.kind === 'stub')
        .map((source) => join(PROTO_ROOT, 'stubs', dirname(source.from))),
    ),
  ]

  return Object.fromEntries(
    dirs
      .flatMap((dir) => walk(dir, () => true))
      .sort()
      .map((file) => [
        relative(join(PROTO_ROOT, 'stubs'), file),
        createHash('sha256').update(readFileSync(file)).digest('hex'),
      ]),
  )
}

export function generatedDigest(dir) {
  const hash = createHash('sha256')

  for (const file of walk(dir, (f) => f.endsWith('.ts'))) {
    const rel = relative(dir, file)

    hash.update(
      `${rel}\0${transformGenerated(readFileSync(file, 'utf8'), rel).code}\0`,
    )
  }

  return hash.digest('hex')
}

export function assertGeneratedUnedited(dir, manifest) {
  if (manifest.content !== generatedDigest(dir)) {
    throw new Error(
      `${relative(PROTO_ROOT, dir)} is not what protos:generate wrote (a file was edited, added or removed, or it predates content fingerprints): run protos:generate`,
    )
  }
}

const legacyPin = (legacy) =>
  legacy ? `${legacy.repo}@${legacy.commit}` : 'none'

export function assertGeneratedCurrent(
  pkg,
  manifest,
  tools = toolVersions(),
  stubs = stubDigests(pkg),
) {
  const pinned = pkg.sources
    .filter((source) => source.repo)
    .map(({ repo, tag }) => `${repo}@${tag}`)
  const generated = manifest.sources.map(({ repo, tag }) => `${repo}@${tag}`)
  const problems = [
    ...(JSON.stringify(pinned) === JSON.stringify(generated)
      ? []
      : [
          `sources: generated from ${generated.join(', ')}; packages.mjs pins ${pinned.join(', ')}`,
        ]),
    ...(manifest.config === configDigest(pkg)
      ? []
      : [
          `config: the packages.mjs entry for ${pkg.dir} (sources, paths, flags or legacy) or scripts/generate.mjs changed since generation`,
        ]),
    ...(legacyPin(pkg.legacy) === legacyPin(manifest.legacy)
      ? []
      : [
          `legacy: generated from ${legacyPin(manifest.legacy)}; packages.mjs pins ${legacyPin(pkg.legacy)}`,
        ]),
    ...(JSON.stringify(stubs) === JSON.stringify(manifest.stubs ?? {})
      ? []
      : [
          `stubs: protoV2/stubs changed since generation (or the manifest predates stub fingerprints)`,
        ]),
    ...Object.entries(tools)
      .filter(([tool, version]) => manifest.tools[tool] !== version)
      .map(
        ([tool, version]) =>
          `${tool}: generated with ${manifest.tools[tool]}; installed ${version}`,
      ),
  ]

  if (problems.length) {
    throw new Error(
      `${pkg.dir}/src/generated is stale (run protos:generate ${pkg.dir}):\n  ${problems.join('\n  ')}`,
    )
  }
}

export function writePackageJson(pkgDir, outDir, npmName) {
  const template = JSON.parse(
    readFileSync(join(PROTO_ROOT, 'package.json.template'), 'utf8'),
  )
  const manifestPath = join(pkgDir, 'src', 'generated', 'manifest.json')

  if (!existsSync(manifestPath)) {
    throw new Error(
      `${relative(PROTO_ROOT, manifestPath)} is missing: run generate first`,
    )
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const pkg = {
    name: npmName,
    ...template,
    injective: {
      sources: manifest.sources,
      ...(manifest.legacy && { legacy: manifest.legacy }),
      stubs: manifest.stubs,
      config: manifest.config,
      content: manifest.content,
      tools: manifest.tools,
      build: { commit: gitHead() },
    },
  }

  writeFileSync(
    join(outDir, 'package.json'),
    JSON.stringify(pkg, null, 2) + '\n',
  )
}

export async function buildPackage(pkg) {
  const pkgDir = join(PROTO_ROOT, pkg.dir)
  const srcDir = join(pkgDir, 'src')
  const outDir = join(pkgDir, 'proto-ts')

  if (!existsSync(join(srcDir, 'generated'))) {
    throw new Error(`${pkg.dir}/src/generated is missing: run generate first`)
  }

  const manifest = JSON.parse(
    readFileSync(join(srcDir, 'generated', 'manifest.json'), 'utf8'),
  )

  assertGeneratedCurrent(pkg, manifest)
  assertGeneratedUnedited(join(srcDir, 'generated'), manifest)

  for (const leftover of ['proto-ts', 'node_modules', 'dist', 'proto']) {
    rmSync(join(pkgDir, leftover), { recursive: true, force: true })
  }

  const counts = transformTree(srcDir)

  console.log(
    `${pkg.dir}: transformed ${counts.files} files (+${counts.imports} .js specifiers, +${counts.pure} PURE)`,
  )
  writeBarrel(pkgDir)
  mkdirSync(outDir, { recursive: true })

  const files = await buildJs(srcDir, outDir)

  console.log(`${pkg.dir}: ${files} JS files, purity gate passed`)
  buildTypes(srcDir, outDir)
  console.log(`${pkg.dir}: declarations emitted`)
  writePackageJson(pkgDir, outDir, pkg.npmName)
  console.log(`${pkg.dir}: built ${relative(PROTO_ROOT, outDir)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const pkg of packagesFromArgs(process.argv.slice(2))) {
    await buildPackage(pkg)
  }
}
