import { join } from 'path'
import { defineConfig, mergeConfig } from 'vitest/config'
import baseConfig from './vitest.config.js'

const candidates: Record<string, string> = JSON.parse(
  process.env.PROTOS_CANDIDATES ?? '{}',
)
const consumerFor = (id: string) =>
  Object.entries(candidates).find(
    ([name]) => id === name || id.startsWith(`${name}/`),
  )?.[1]

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [
      {
        name: 'packed-proto-candidates',
        enforce: 'pre',
        async resolveId(id, _importer, options) {
          const consumer = consumerFor(id)

          if (!consumer) {
            return null
          }

          const resolved = await this.resolve(id, join(consumer, 'index.js'), {
            ...options,
            skipSelf: true,
          })

          if (!resolved) {
            throw new Error(`${id} does not resolve from the packed candidate`)
          }

          return resolved
        },
      },
    ],
    resolve: {
      // The candidates sit outside node_modules: without dedupe they would resolve
      // @protobuf-ts/* from protoV2/node_modules, a second copy.
      dedupe: ['@protobuf-ts/runtime', '@protobuf-ts/runtime-rpc'],
    },
  }),
)
