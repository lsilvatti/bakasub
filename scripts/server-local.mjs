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

for (const dir of ['data', 'config', 'media']) mkdirSync(join(local, dir), { recursive: true })

// Not the default 6565: keeps dev clear of a local container running on it.
const port = process.env.BAKASUB_PORT ?? '21111'
const webPort = process.env.BAKASUB_WEB_PORT ?? '5173'
const env = { ...process.env, BAKASUB_PORT: port, BAKASUB_WEB_PORT: webPort }

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const children = new Set()

function run(cmd, args) {
  const child = spawn(cmd, args, { cwd: root, env, stdio: 'inherit' })
  children.add(child)
  child.once('exit', () => children.delete(child))
  return child
}

function once(cmd, args) {
  return new Promise((ok, fail) =>
    run(cmd, args).once('exit', (code) =>
      code === 0 ? ok() : fail(new Error(`${cmd} ${args.join(' ')} saiu com código ${code}`))
    )
  )
}

let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  const running = [...children].filter((c) => c.exitCode === null && c.signalCode === null)
  if (running.length === 0) process.exit(code)

  const exits = running.map((c) => new Promise((r) => c.once('exit', r)))
  for (const child of running) child.kill('SIGTERM')
  setTimeout(() => {
    for (const child of running) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    process.exit(code)
  }, 3000).unref()
  Promise.all(exits).then(() => process.exit(code))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

function banner(url) {
  console.log(`\nBakaSub (servidor local) em ${url}`)
  console.log(
    `Acesso: ${join(local, 'config', 'auth.json')} (apague para ver a configuração inicial)`
  )
  console.log(`Vídeos de teste: ${join(local, 'media')}\n`)
}

/** Fails before building, instead of `node --watch` looping on EADDRINUSE. */
function assertPortFree(p, label, envVar) {
  return new Promise((ok, fail) => {
    const probe = createServer()
    probe.once('error', () =>
      fail(
        new Error(
          `a porta ${p} (${label}) já está em uso (veja quem: ss -ltnp | grep :${p}). Use ${envVar}=<outra> npm run dev:web.`
        )
      )
    )
    probe.listen(Number(p), '127.0.0.1', () => probe.close(ok))
  })
}

try {
  await assertPortFree(port, 'servidor', 'BAKASUB_PORT')
  await assertPortFree(webPort, 'web', 'BAKASUB_WEB_PORT')
  // First build before `node --watch`, then the watcher rewrites the bundle on every change.
  await once(npx, ['vite', 'build', '--config', 'vite.server.config.mts'])
  run(npx, ['vite', 'build', '--config', 'vite.server.config.mts', '--watch'])
  // data/, config/ (master key, auth.json), and media/ all live under .local-server/.
  run(process.execPath, [
    '--watch',
    '--enable-source-maps',
    'out/server/index.mjs',
    '--root',
    local
  ])
  run(npx, ['vite', '--config', 'vite.web.config.mts']).once('exit', (code) => stop(code ?? 1))
  banner(`http://localhost:${webPort}`)
} catch (err) {
  console.error(err.message)
  stop(1)
}
