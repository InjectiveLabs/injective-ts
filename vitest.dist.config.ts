import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['etc/bundle-size/dist.spec.mjs'],
    testTimeout: 30000,
  },
})
