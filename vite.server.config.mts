import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Headless server bundle (`node out/server/index.mjs`): the same main modules as the desktop,
 * no Electron. Dependencies stay external (installed with `npm ci --omit=dev` next to it).
 */
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared'), '@main': resolve('src/main') } },
  build: {
    ssr: resolve('src/server/index.ts'),
    outDir: 'out/server',
    emptyOutDir: true,
    target: 'node24',
    minify: false,
    sourcemap: true,
    rollupOptions: {
      output: { format: 'es', entryFileNames: 'index.mjs' }
    }
  },
  ssr: { target: 'node' }
})
