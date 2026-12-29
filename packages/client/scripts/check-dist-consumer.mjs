import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'

const DIR = fileURLToPath(new URL('./dist-consumer/', import.meta.url))
const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc')

const runNode = promisify(execFile)

export const checkDistConsumer = async () => {
  try {
    await runNode(process.execPath, [TSC, '-p', DIR])
    await runNode(process.execPath, [`${DIR}index.ts`])

    console.log('✓ an extension of a third party works with what is published')

    return true
  } catch (error) {
    console.log('✗ an extension of a third party fails with what is published')
    console.log(error.stdout || error.stderr || error)

    return false
  }
}
