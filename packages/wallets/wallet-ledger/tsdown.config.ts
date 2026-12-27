import { definePackageConfig } from '../../../etc/tsdown-helpers.js'

export default definePackageConfig({
  deps: {
    // Force bundling of @ledgerhq/* packages (even though they use dynamic imports)
    // This is needed so Buffer injection can process their code
    alwaysBundle: [/@ledgerhq\/.*/],
    // Everything @ledgerhq/* pulls into the bundle; review additions.
    onlyBundle: [
      /^@ledgerhq\//,
      '@ethersproject/constants',
      'bip32-path',
      'crypto-js',
      'events',
      'rxjs',
      'semver',
      'tslib',
    ],
  },
  inputOptions: {
    resolve: {
      // Required for platform: 'neutral' to resolve @ledgerhq packages correctly
      mainFields: ['module', 'main'],
    },
    transform: {
      inject: {
        Buffer: ['buffer', 'Buffer'],
      },
    },
  },
})
