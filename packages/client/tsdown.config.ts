import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    'actions/index': './src/actions/index.ts',
    'actions/bank/index': './src/actions/bank/index.ts',
    'actions/tx/index': './src/actions/tx/index.ts',
    viem: './src/signers/viem.ts',
    cosmos: './src/signers/cosmos.ts',
    local: './src/signers/local.ts',
    'encoding/index': './src/encoding/index.ts',
  },
  format: ['esm'],
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  dts: true,
  clean: true,
  sourcemap: true,
  deps: { onlyBundle: [] },
})
