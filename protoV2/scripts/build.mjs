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
import { packagesFromArgs } from '../packages.mjs'
import { transformGenerated } from './transform.mjs'

export const PROTO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const TSC = join(PROTO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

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
  const totals = { files: 0, imports: 0 }

  for (const file of walk(join(srcDir, 'generated'), isTs)) {
    const { code, imports } = transformGenerated(readFileSync(file, 'utf8'))

    writeFileSync(file, code)
    totals.files++
    totals.imports += imports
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

function writeBarrel(srcDir) {
  const template = readFileSync(join(srcDir, 'index.template.ts'), 'utf8')

  writeFileSync(join(srcDir, 'index.ts'), transformGenerated(template).code)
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
    .update(JSON.stringify({ sources: pkg.sources }))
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
      `${rel}\0${transformGenerated(readFileSync(file, 'utf8')).code}\0`,
    )
  }

  return hash.digest('hex')
}

export function assertGeneratedUnedited(dir, manifest) {
  if (manifest.content !== generatedDigest(dir)) {
    throw new Error(
      `${relative(PROTO_ROOT, dir)} is not what protos:generate wrote (a file was edited, added or removed): run protos:generate`,
    )
  }
}

export function assertGeneratedCurrent(
  pkg,
  manifest,
  tools = toolVersions(),
  stubs = stubDigests(pkg),
) {
  const problems = [
    ...(manifest.config === configDigest(pkg)
      ? []
      : [
          `config: the packages.mjs entry for ${pkg.dir} (sources, paths or flags) or scripts/generate.mjs changed since generation`,
        ]),
    ...(JSON.stringify(stubs) === JSON.stringify(manifest.stubs)
      ? []
      : [`stubs: protoV2/stubs changed since generation`]),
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

function writePackageJson(outDir, npmName, manifest) {
  const template = JSON.parse(
    readFileSync(join(PROTO_ROOT, 'package.json.template'), 'utf8'),
  )
  const pkg = {
    name: npmName,
    ...template,
    injective: {
      sources: manifest.sources,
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
  const manifestPath = join(srcDir, 'generated', 'manifest.json')

  if (!existsSync(manifestPath)) {
    throw new Error(`${pkg.dir}/src/generated is missing: run protos:generate`)
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  assertGeneratedCurrent(pkg, manifest)
  assertGeneratedUnedited(join(srcDir, 'generated'), manifest)

  for (const leftover of ['proto-ts', 'node_modules', 'dist', 'proto']) {
    rmSync(join(pkgDir, leftover), { recursive: true, force: true })
  }

  const counts = transformTree(srcDir)

  console.log(
    `${pkg.dir}: transformed ${counts.files} files (+${counts.imports} .js specifiers)`,
  )
  writeBarrel(srcDir)
  mkdirSync(outDir, { recursive: true })

  const files = await buildJs(srcDir, outDir)

  console.log(`${pkg.dir}: ${files} JS files built`)
  buildTypes(srcDir, outDir)
  console.log(`${pkg.dir}: declarations emitted`)
  writePackageJson(outDir, pkg.npmName, manifest)
  console.log(`${pkg.dir}: built ${relative(PROTO_ROOT, outDir)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const pkg of packagesFromArgs(process.argv.slice(2))) {
    await buildPackage(pkg)
  }
}
