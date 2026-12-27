import { definePackageConfig } from '../../etc/tsdown-helpers.js'

export default definePackageConfig({
  entry: {
    // Existing entry points (keep for backward compatibility)
    index: './src/index.ts',
    exports: './src/exports.ts',
    cosmjs: './src/cosmjs.ts',

    'client/indexer': './src/client/indexer/index.ts',
    'client/chain': './src/client/chain/index.ts',
    'client/wasm': './src/client/wasm/index.ts',
    'client/abacus': './src/client/abacus/index.ts',
    'client/platformServices': './src/client/platformServices/index.ts',
    'client/tcAbacus': './src/client/tcAbacus/index.ts',
    'client/olp': './src/client/olp/index.ts',
    'core/modules': './src/core/modules/index.ts',
    'core/accounts': './src/core/accounts/index.ts',
    'core/tx': './src/core/tx/index.ts',
    'proto/cosmos-tx': './src/proto/cosmos-tx.ts',
    types: './src/types/index.ts',
    'types/light': './src/types/light.ts',
    utils: './src/utils/index.ts',
    'utils/address': './src/utils/address-light.ts',
    'utils/constants': './src/utils/constants.ts',
    'utils/encoding': './src/utils/encoding-light.ts',
    'utils/light': './src/utils/light.ts',
    service: './src/service/index.ts',
  },
})
