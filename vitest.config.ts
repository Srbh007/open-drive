import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    pool: 'forks',
    // The full suite ran out of memory starting PGlite in every worker at once; cap the parallel workers.
    maxWorkers: 4,
    // PGlite boots a real Postgres and runs every migration per test; give it room when files run in parallel.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    env: {
      SKIP_ENV_VALIDATION: "1"
    },
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/e2e/**'],
  },
  resolve: {
    alias: {
      'server-only': path.resolve(__dirname, 'node_modules/server-only/empty.js')
    }
  }
})
