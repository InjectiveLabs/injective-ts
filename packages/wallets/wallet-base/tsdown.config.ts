import { definePackageConfig } from '../../../etc/tsdown-helpers.js'

export default definePackageConfig({
  entry: {
    index: './src/index.ts',
    'runtime-light': './src/runtime-light.ts',
  },
})
