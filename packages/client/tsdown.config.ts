import { defineConfig } from 'tsdown'
import type { UserConfig } from 'tsdown'

const shared: UserConfig = {
  entry: {
    index: './src/index.ts',
    'actions/index': './src/actions/index.ts',
    'actions/authz/index': './src/actions/authz/index.ts',
    'actions/bank/index': './src/actions/bank/index.ts',
    'actions/derivatives/index': './src/actions/derivatives/index.ts',
    'actions/feegrant/index': './src/actions/feegrant/index.ts',
    'actions/portfolio/index': './src/actions/portfolio/index.ts',
    'actions/signer/index': './src/actions/signer/index.ts',
    'actions/spot/index': './src/actions/spot/index.ts',
    'actions/staking/index': './src/actions/staking/index.ts',
    'actions/tx/index': './src/actions/tx/index.ts',
    'actions/wasm/index': './src/actions/wasm/index.ts',
    'autosign/index': './src/autosign/index.ts',
    'extension/index': './src/extension/index.ts',
    'referral/index': './src/referral/index.ts',
    'rfq/index': './src/rfq/index.ts',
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
  // Bundled declarations share a chunk, in which `fetchMarket` of one scope
  // becomes `fetchMarket$1` next to that of another.
  { ...shared, clean: false, unbundle: true, dts: { dtsOnly: true } },
])
