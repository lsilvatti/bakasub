#!/usr/bin/env node
// `npm run dev:web`: the server version on this machine, without Docker. The server is rebuilt
// and restarted on change, the renderer is served with HMR on :5173. Data lives in .local-server/.
// To check the production bundle, build and run the Docker image instead.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const local = join(root, '.local-server')

for (const dir of ['data', 'config', 'media', 'output']) mkdirSync(join(local, dir), { recursive: true })

// Not 8080: Steam, proxies and other dev servers often hold it on desktops.
const port = process.env.BAKASUB_PORT ?? '21111'
const webPort = process.env.BAKASUB_WEB_PORT ?? '5173'
const env = {
  ...process.env,
  BAKASUB_PORT: port,
  BAKASUB_DATA_DIR: process.env.BAKASUB_DATA_DIR ?? join(local, 'data'),
  BAKASUB_MEDIA_DIRS:
    process.env.BAKASUB_MEDIA_DIRS ?? `${join(local, 'media')},${join(local, 'output')}`,
  // auth.json (sign-in settings): delete it to see the setup screen again.
  BAKASUB_CONFIG_DIR: process.env.BAKASUB_CONFIG_DIR ?? join(local, 'config'),
  // Throwaway key so the vault is encrypted like in Docker; never reuse it for real data.
  BAKASUB_MASTER_KEY: process.env.BAKASUB_MASTER_KEY ?? 'bakasub-dev-master-key'
}

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const children = new Set()

function run(cmd, args) {
  const child = spawn(cmd, args, { cwd: root, env, stdio: 'inherit' })
  children.add(child)
  child.on('exit', () => children.delete(child))
  return child
}

function once(cmd, args) {
  return new Promise((ok, fail) =>
    run(cmd, args).on('exit', (code) =>
      code === 0 ? ok() : fail(new Error(`${cmd} ${args.join(' ')} saiu com código ${code}`))
    )
  )
}

let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => process.exit(code), 3000).unref()
  if (children.size === 0) process.exit(code)
  else
    Promise.all([...children].map((c) => new Promise((r) => c.on('exit', r)))).then(() =>
      process.exit(code)
    )
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

function banner(url) {
  console.log(`\nBakaSub (servidor local) em ${url}`)
  console.log(`Acesso: ${join(local, 'config', 'auth.json')} (apague para ver a configuração inicial)`)
  console.log(`Vídeos de teste: ${join(local, 'media')}\n`)
}

/** Fails before building, instead of `node --watch` looping on EADDRINUSE. */
function assertPortFree(p) {
  return new Promise((ok, fail) => {
    const probe = createServer()
    probe.once('error', () =>
      fail(
        new Error(
          `a porta ${p} já está em uso (veja quem: ss -ltnp | grep :${p}). Use BAKASUB_PORT=<outra> npm run dev:web.`
        )
      )
    )
    probe.listen(Number(p), '127.0.0.1', () => probe.close(ok))
  })
}

try {
  await assertPortFree(port)
  // First build before `node --watch`, then the watcher rewrites the bundle on every change.
  await once(npx, ['vite', 'build', '--config', 'vite.server.config.mts'])
  run(npx, ['vite', 'build', '--config', 'vite.server.config.mts', '--watch'])
  run(process.execPath, ['--watch', '--enable-source-maps', 'out/server/index.mjs'])
  run(npx, ['vite', '--config', 'vite.web.config.mts']).on('exit', (code) => stop(code ?? 1))
  banner(`http://localhost:${webPort}`)
} catch (err) {
  console.error(err.message)
  stop(1)
}
