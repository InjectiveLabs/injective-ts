import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['etc/bundle-size/dist.spec.mjs'],
    testTimeout: 30000,
  },
})
