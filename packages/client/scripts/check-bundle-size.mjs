import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { basename } from 'node:path'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { checkDistConsumer } from './check-dist-consumer.mjs'

const KIB = 1024
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url))
const VERBOSE = process.argv.includes('--verbose')

const FEE_DELEGATION_CHUNK_PATTERN = /injective_exchange_rpc_pb\.client/

const CASES = [
  {
    name: 'createBaseClient + fetchBalance',
    budget: 35 * KIB,
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { fetchBalance } from '@injectivelabs/client/actions/bank'
    `,
  },
  {
    name: 'createBaseClient + bank.send + fromViem',
    budget: 85 * KIB,
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { send } from '@injectivelabs/client/actions/bank'
      export { fromViem } from '@injectivelabs/client/viem'
    `,
    optional: FEE_DELEGATION_CHUNK_PATTERN,
  },
  {
    name: 'createClient, with all of its scopes',
    budget: 195 * KIB,
    code: `
      import { createClient } from '@injectivelabs/client'

      export const client = createClient()
      export const {
        tx,
        bank,
        spot,
        wasm,
        authz,
        signer,
        staking,
        feegrant,
        portfolio,
        derivatives,
      } = client
    `,
    optional: FEE_DELEGATION_CHUNK_PATTERN,
  },
  {
    name: 'createBaseClient + autosign + indexedDbVault',
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { autosign, indexedDbVault } from '@injectivelabs/client/autosign'
    `,
    optional: FEE_DELEGATION_CHUNK_PATTERN,
  },
  {
    name: 'accounts, with viem',
    budget: 60 * KIB,
    code: `export * from '@injectivelabs/client/accounts'`,
  },
  {
    name: 'wagmi, with viem',
    budget: 75 * KIB,
    code: `export * from '@injectivelabs/client/wagmi'`,
  },
  {
    name: 'createBaseClient + referral',
    budget: 101 * KIB,
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { referral } from '@injectivelabs/client/referral'
    `,
    optional: FEE_DELEGATION_CHUNK_PATTERN,
  },
  {
    name: 'createBaseClient + rfq',
    budget: 137 * KIB,
    code: `
      export { createBaseClient } from '@injectivelabs/client'
      export { rfq, parseRfqFills } from '@injectivelabs/client/rfq'
    `,
    optional: FEE_DELEGATION_CHUNK_PATTERN,
  },
]

const formatSize = (bytes) => `${(bytes / KIB).toFixed(2)} KB (${bytes} bytes)`

const sumGzip = (chunks) => chunks.reduce((sum, { gzip }) => sum + gzip, 0)

const bundle = async ({ code, optional }) => {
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
  const reach = (start, follows) => {
    const reached = new Set()
    const visit = (chunk) => {
      if (reached.has(chunk)) {
        return
      }

      reached.add(chunk)

      for (const { path, kind } of chunk.imports) {
        const next = chunks.find((it) => it.path === path)

        if (follows(kind, next)) {
          visit(next)
        }
      }
    }

    visit(start)

    return reached
  }

  const entry = chunks.find(({ entryPoint }) => entryPoint === 'entry.js')
  const initial = reach(entry, (kind) => kind === 'import-statement')
  const required = reach(
    entry,
    (_kind, { entryPoint = '' }) => !optional?.test(entryPoint),
  )
  const all = reach(entry, () => true)

  if (optional && all.size === required.size) {
    throw new Error(`No chunk matches ${optional}, so the budget is off`)
  }

  return {
    initial: [...initial],
    required: [...required],
    lazy: [...required].filter((chunk) => !initial.has(chunk)),
    optional: [...all].filter((chunk) => !required.has(chunk)),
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

const printChunks = (label, chunks) => {
  for (const chunk of chunks) {
    console.log(`    ${label} ${formatSize(chunk.gzip)} gzip  ${chunk.name}`)

    if (VERBOSE) {
      printContents([chunk])
    }
  }
}

const checkBudget = async ({ name, budget = Infinity, ...input }) => {
  const { lazy, initial, optional, required } = await bundle(input)
  const total = sumGzip(required)
  const isWithin = total <= budget

  const hasBudget = budget !== Infinity

  console.log(`${hasBudget ? (isWithin ? '✓' : '✗') : 'ℹ'} ${name}`)
  console.log(`    total:    ${formatSize(total)} gzip`)
  console.log(
    `    budget:   ${hasBudget ? `${formatSize(budget)} gzip` : 'none, only for information'}`,
  )
  console.log(`    initial:  ${formatSize(sumGzip(initial))} gzip`)

  if (VERBOSE) {
    printContents(initial)
  }

  printChunks('lazy:    ', lazy)
  printChunks('optional:', optional)

  return isWithin
}

const PROBES = {
  '.': [
    'ValidationError',
    ({ createBaseClient }) => createBaseClient().withSigner(undefined),
  ],
  './actions': [
    'ValidationError',
    ({ bank }, client) =>
      client.extend(bank()).bank.listBalances({ address: 'invalid' }),
  ],
  './actions/authz': [
    'ValidationError',
    ({ prepareGrant }, client) => prepareGrant(client, {}),
  ],
  './actions/bank': [
    'ValidationError',
    ({ fetchBalance }, client) => fetchBalance(client, {}),
  ],
  './actions/derivatives': [
    'ValidationError',
    ({ fetchMarket }, client) => fetchMarket(client, {}),
  ],
  './actions/feegrant': [
    'ValidationError',
    ({ fetchAllowance }, client) => fetchAllowance(client, {}),
  ],
  './actions/portfolio': [
    'ValidationError',
    ({ fetchPortfolio }, client) => fetchPortfolio(client, {}),
  ],
  './actions/signer': [
    'ValidationError',
    ({ signMessage }, client) => signMessage(client, {}),
  ],
  './actions/spot': [
    'ValidationError',
    ({ fetchMarket }, client) => fetchMarket(client, {}),
  ],
  './actions/staking': [
    'ValidationError',
    ({ fetchValidator }, client) => fetchValidator(client, {}),
  ],
  './actions/tx': [
    'ValidationError',
    ({ fetchTx }, client) => fetchTx(client, { hash: 'invalid' }),
  ],
  './actions/wasm': [
    'ValidationError',
    ({ fetchContractInfo }, client) => fetchContractInfo(client, {}),
  ],
  './autosign': ['ValidationError', ({ autosign }) => autosign({ grants: [] })],
  './extension': [
    'ValidationError',
    ({ validateInput, createAddressSchema }) =>
      validateInput(createAddressSchema(), 'invalid'),
  ],
  './referral': [
    'ValidationError',
    ({ fetchCode }, client) => fetchCode(client, {}),
  ],
  './rfq': [
    'ValidationError',
    ({ prepareSetup }, client) => prepareSetup(client, {}),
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

const checkExports = async () => {
  const json = await readFile(new URL('../package.json', import.meta.url))
  const subpaths = Object.keys(JSON.parse(json).exports)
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

const results = [await checkExports(), await checkDistConsumer()]

for (const input of CASES) {
  results.push(await checkBudget(input))
}

if (results.includes(false)) {
  console.error('\nFailed. Run with --verbose to see what takes up space.')
  process.exitCode = 1
}
