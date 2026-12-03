import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const backend = `http://127.0.0.1:${process.env['BAKASUB_PORT'] ?? '21111'}`

/**
 * The renderer as a plain web app, outside Electron. `npm run dev:web` serves it with HMR and
 * proxies the API to the headless server, so the browser sees one origin; `changeOrigin` stays
 * off so the server's same-origin check compares the Origin with the Host the browser actually
 * used. `npm run build:web` writes the same `out/renderer` as `electron-vite build` (relative
 * asset paths, minified) without building the Electron main and preload: the Docker image
 * serves only this.
 */
export default defineConfig(({ command }) => ({
  root: resolve('src/renderer'),
  base: command === 'build' ? './' : '/',
  resolve: {
    alias: { '@renderer': resolve('src/renderer/src'), '@shared': resolve('src/shared') }
  },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve('out/renderer'), emptyOutDir: true, minify: true },
  server: {
    port: Number(process.env['BAKASUB_WEB_PORT'] ?? 5173),
    strictPort: true,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/artwork': { target: backend, changeOrigin: false },
      '/healthz': { target: backend, changeOrigin: false }
    }
  }
}))
