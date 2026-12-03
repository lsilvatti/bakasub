import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

// The headless server only ships as the linux/amd64 container, so its tests (and the
// system-mode sidecar test, which fakes POSIX executables on PATH) assume POSIX paths.
// They run on the Linux runner and in the Docker smoke test, not on Windows.
const posixOnly =
  process.platform === 'win32'
    ? ['src/server/**', 'src/main/sidecars/system-sidecar-manager.test.ts']
    : []

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  test: {
    // Main: Node puro (nada pode importar `electron`). Renderer: `// @vitest-environment jsdom`
    // no topo de cada arquivo de teste.
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: [...configDefaults.exclude, ...posixOnly],
    clearMocks: true,
    // Above the 5s `asyncUtilTimeout` of the DOM setup, so a slow lazy screen is not cut short.
    testTimeout: 15000,
    setupFiles: ['src/renderer/src/test/setup-dom.ts']
  }
})
