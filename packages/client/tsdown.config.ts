import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    'actions/index': './src/actions/index.ts',
    'actions/authz/index': './src/actions/authz/index.ts',
    'actions/bank/index': './src/actions/bank/index.ts',
    'actions/feegrant/index': './src/actions/feegrant/index.ts',
    'actions/staking/index': './src/actions/staking/index.ts',
    'actions/tx/index': './src/actions/tx/index.ts',
    'actions/wasm/index': './src/actions/wasm/index.ts',
    'autosign/index': './src/autosign/index.ts',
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
