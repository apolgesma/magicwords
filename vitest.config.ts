import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: { alias: { '@core': resolve(import.meta.dirname, 'src/core') } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The default worker pools fail on this machine (Node 24 + Vitest: "reading 'config'").
    // vmForks runs each file in a VM context inside a child process and works.
    pool: 'vmForks'
  }
})
