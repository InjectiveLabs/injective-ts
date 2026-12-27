import { definePackageConfig } from '../../../etc/tsdown-helpers.js'

export default definePackageConfig({
  entry: {
    index: './src/index.ts',
    strategy: './src/strategy/index.ts',
    broadcaster: './src/broadcaster/index.ts',
  },
})
