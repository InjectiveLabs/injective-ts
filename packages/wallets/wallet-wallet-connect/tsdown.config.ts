import { defineConfig } from 'tsdown'
import { createSimpleOnSuccess } from '../../../etc/tsdown-helpers.js'

export default defineConfig({
  entry: './src/index.ts',
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  treeshake: true,
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  deps: {
    neverBundle: [
      '@walletconnect/types',
      '@walletconnect/utils',
      '@injectivelabs/utils',
      '@injectivelabs/sdk-ts',
      '@injectivelabs/networks',
      '@injectivelabs/ts-types',
      '@injectivelabs/exceptions',
      '@injectivelabs/wallet-base',
      '@injectivelabs/wallet-core',
      '@walletconnect/ethereum-provider',
    ],
  },
  onSuccess: createSimpleOnSuccess(),
})
