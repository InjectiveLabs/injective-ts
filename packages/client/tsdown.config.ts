import { defineConfig } from 'tsdown'
import type { UserConfig } from 'tsdown'

const shared: UserConfig = {
  entry: {
    index: './src/index.ts',
    'actions/index': './src/actions/index.ts',
    'actions/authz/index': './src/actions/authz/index.ts',
    'actions/signer/index': './src/actions/signer/index.ts',
    'actions/tx/index': './src/actions/tx/index.ts',
    'autosign/index': './src/autosign/index.ts',
    'extension/index': './src/extension/index.ts',
    viem: './src/signers/viem.ts',
    cosmos: './src/signers/cosmos.ts',
    local: './src/signers/local.ts',
    'legacy-wallet': './src/signers/legacy-wallet.ts',
    'accounts/index': './src/accounts/index.ts',
    'wagmi/index': './src/wagmi/index.ts',
    'encoding/index': './src/encoding/index.ts',
  },
  format: ['esm'],
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  deps: { onlyBundle: [] },
}

export default defineConfig([
  { ...shared, clean: true, sourcemap: true, dts: false },
  // Bundled declarations share a chunk, in which a name that two entries export
  // becomes `name$1` in one of them.
  { ...shared, clean: false, unbundle: true, dts: { dtsOnly: true } },
])
