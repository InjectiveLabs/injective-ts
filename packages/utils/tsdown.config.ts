import { definePackageConfig } from '../../etc/tsdown-helpers.js'

export default definePackageConfig({
  entry: {
    http: './src/http.ts',
    index: './src/index.ts',
    light: './src/light.ts',
    time: './src/time.ts',
    status: './src/status.ts',
    helpers: './src/helpers.ts',
    numbers: './src/numbers.ts',
    storage: './src/storage.ts',
    constants: './src/constants.ts',
    formatters: './src/formatters.ts',
    'big-number': './src/big-number.ts',
    'test-utils/index': './src/test-utils/index.ts',
  },
})
