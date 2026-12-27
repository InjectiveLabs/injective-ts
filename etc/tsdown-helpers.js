import { defineConfig } from 'tsdown'

/** Shared build config; `options` overrides the defaults. */
export function definePackageConfig({ deps, ...options } = {}) {
  return defineConfig({
    entry: './src/index.ts',
    format: {
      cjs: { outDir: 'dist/cjs' },
      esm: { outDir: 'dist/esm' },
    },
    dts: true,
    clean: true,
    treeshake: true,
    platform: 'neutral',
    target: 'es2022',
    ...options,
    deps: {
      // onlyBundle does not check workspace packages, so keep them external here.
      neverBundle: [/^@injectivelabs\//],
      // Fail when any other undeclared dependency would be bundled.
      onlyBundle: [],
      ...deps,
    },
  })
}
