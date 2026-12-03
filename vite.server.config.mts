import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Headless server bundle (`node out/server/index.mjs`): the same main modules as the desktop,
 * no Electron. The JS dependencies are bundled in; only the packages that ship a binary stay
 * external, so the Docker image installs just those (see `SERVER_RUNTIME_PACKAGES`).
 */
export const SERVER_RUNTIME_PACKAGES = ['@libsql/client', '7zip-bin']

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
  ssr: { target: 'node', noExternal: true, external: SERVER_RUNTIME_PACKAGES }
})
