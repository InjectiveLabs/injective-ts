import { defineConfig } from 'tsdown'
import { createNestedOnSuccess } from '../../../etc/tsdown-helpers.js'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    'runtime-light': './src/runtime-light.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  treeshake: true,
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  deps: {
    neverBundle: [
      '@injectivelabs/exceptions',
      '@injectivelabs/networks',
      '@injectivelabs/sdk-ts',
      '@injectivelabs/ts-types',
      '@injectivelabs/utils',
      'axios',
      'store2',
      'http-status-codes',
      'form-data',
      'crypto',
      'http',
      'https',
      'http2',
      'util',
      'zlib',
      'stream',
      'events',
      'url',
      'assert',
    ],
  },
  onSuccess: createNestedOnSuccess(),
})
