import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { basename } from 'node:path'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { checkDistConsumer } from './check-dist-consumer.mjs'

const KIB = 1024
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url))
const VERBOSE = process.argv.includes('--verbose')

const BUNDLE_CASES = [
  {
    name: 'createClient, with all of its scopes',
    code: `
      import { createClient } from '@injectivelabs/client'

      export const { tx, authz, signer } = createClient()
    `,
  },
  {
    name: 'createBaseClient + autosign + indexedDbVault',
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { autosign, indexedDbVault } from '@injectivelabs/client/autosign'
    `,
  },
]

const formatSize = (bytes) => `${(bytes / KIB).toFixed(2)} KB (${bytes} bytes)`

const describeSize = (chunks) => {
  const minified = chunks.reduce((sum, { bytes }) => sum + bytes, 0)
  const gzipped = chunks.reduce((sum, { gzip }) => sum + gzip, 0)

  return `${formatSize(minified)} minified, ${formatSize(gzipped)} gzip`
}

const bundle = async (code) => {
  const { metafile, outputFiles } = await build({
    write: false,
    bundle: true,
    minify: true,
    format: 'esm',
    metafile: true,
    outdir: 'out',
    splitting: true,
    logLevel: 'error',
    platform: 'browser',
    absWorkingDir: PACKAGE_DIR,
    stdin: { contents: code, sourcefile: 'entry.js', resolveDir: PACKAGE_DIR },
  })
  const files = new Map(
    outputFiles.map(({ path, contents }) => [basename(path), contents]),
  )
  const chunks = Object.entries(metafile.outputs).map(([path, output]) => ({
    ...output,
    path,
    name: basename(path),
    gzip: gzipSync(files.get(basename(path))).length,
  }))

  /**
   * What loading the chunk ends up loading. esbuild also writes chunks for
   * imports that it then drops as unused, so follow the ones that are left.
   */
  const reach = (start, kinds) => {
    const reached = new Set()
    const visit = (chunk) => {
      if (reached.has(chunk)) {
        return
      }

      reached.add(chunk)

      for (const { path, kind } of chunk.imports) {
        if (kinds.includes(kind)) {
          visit(chunks.find((it) => it.path === path))
        }
      }
    }

    visit(start)

    return reached
  }

  const entry = chunks.find(({ entryPoint }) => entryPoint === 'entry.js')
  const initial = reach(entry, ['import-statement'])
  const all = reach(entry, ['import-statement', 'dynamic-import'])

  return {
    initial: [...initial],
    lazy: [...all].filter((chunk) => !initial.has(chunk)),
  }
}

const printContents = (chunks) => {
  const sizes = new Map()

  for (const { inputs } of chunks) {
    for (const [path, { bytesInOutput }] of Object.entries(inputs)) {
      const name = path.replace(/^.*node_modules\//, '')

      sizes.set(name, (sizes.get(name) ?? 0) + bytesInOutput)
    }
  }

  ;[...sizes]
    .filter(([, size]) => size > 0)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 30)
    .forEach(([name, size]) => {
      console.log(`      ${String(size).padStart(7)}  ${name}`)
    })
}

const checkBundle = async ({ name, code }) => {
  try {
    const { lazy, initial } = await bundle(code)

    console.log(`✓ ${name}`)
    console.log(`    initial: ${describeSize(initial)}`)

    if (VERBOSE) {
      printContents(initial)
    }

    for (const chunk of lazy) {
      console.log(`    lazy:    ${describeSize([chunk])}  ${chunk.name}`)

      if (VERBOSE) {
        printContents([chunk])
      }
    }

    return true
  } catch (error) {
    console.log(`✗ ${name} can not be bundled`)
    console.log(error)

    return false
  }
}

const PROBES = {
  '.': [
    'ValidationError',
    ({ createBaseClient }) => createBaseClient().withSigner(undefined),
  ],
  './actions': [
    'ValidationError',
    ({ tx }, client) =>
      client.extend(tx()).tx.fetchAccount({ address: 'invalid' }),
  ],
  './actions/authz': [
    'ValidationError',
    ({ prepareGrant }, client) => prepareGrant(client, {}),
  ],
  './actions/signer': [
    'ValidationError',
    ({ signMessage }, client) => signMessage(client, {}),
  ],
  './actions/tx': [
    'ValidationError',
    ({ fetchTx }, client) => fetchTx(client, { hash: 'invalid' }),
  ],
  './autosign': ['ValidationError', ({ autosign }) => autosign({ grants: [] })],
  './extension': [
    'ValidationError',
    ({ validateInput, createAddressSchema }) =>
      validateInput(createAddressSchema(), 'invalid'),
  ],
  './viem': ['SignerError', ({ fromViem }) => fromViem({})],
  './cosmos': ['SignerError', ({ fromOfflineSigner }) => fromOfflineSigner({})],
  './local': ['SignerError', ({ fromPrivateKey }) => fromPrivateKey('invalid')],
  './legacy-wallet': [
    'SignerError',
    ({ fromWalletStrategy }) =>
      fromWalletStrategy({
        getWallet: () => 'keplr',
        getAddresses: async () => [],
      }).getAccount(),
  ],
  './accounts': [
    'ValidationError',
    ({ derivationPaths }) => derivationPaths.ledgerLive(-1),
  ],
  './wagmi': [
    'ValidationError',
    ({ createAccountProvider }) => createAccountProvider({ chains: [] }),
  ],
  './encoding': ['ValidationError', ({ hexToBytes }) => hexToBytes('invalid')],
}

const checkExport = async (subpath, root) => {
  const probe = PROBES[subpath]

  if (!probe) {
    return `${subpath} has no probe in this script`
  }

  const [errorName, run] = probe

  try {
    const module = await import(`@injectivelabs/client${subpath.slice(1)}`)

    await run(module, root.createBaseClient())

    return `${subpath} did not throw a ${errorName}`
  } catch (error) {
    return error instanceof root[errorName]
      ? undefined
      : `${subpath} did not throw the ${errorName} of the package: ${error}`
  }
}

const checkExports = async (subpaths) => {
  const root = await import('@injectivelabs/client')
  const failures = Object.keys(PROBES)
    .filter((subpath) => !subpaths.includes(subpath))
    .map((subpath) => `${subpath} is not in the exports of package.json`)

  for (const subpath of subpaths) {
    failures.push(await checkExport(subpath, root))
  }

  const messages = failures.filter(Boolean)

  console.log(
    `${messages.length === 0 ? '✓' : '✗'} ${subpaths.length} subpaths can be ` +
      'imported, and share the error classes',
  )
  messages.forEach((message) => console.log(`    ${message}`))

  return messages.length === 0
}

const json = await readFile(new URL('../package.json', import.meta.url))
const subpaths = Object.keys(JSON.parse(json).exports)
const exportCases = subpaths.map((subpath) => ({
  name: subpath,
  code: `export * from '@injectivelabs/client${subpath.slice(1)}'`,
}))
const results = [await checkExports(subpaths), await checkDistConsumer()]

for (const input of [...exportCases, ...BUNDLE_CASES]) {
  results.push(await checkBundle(input))
}

if (results.includes(false)) {
  process.exitCode = 1
}
