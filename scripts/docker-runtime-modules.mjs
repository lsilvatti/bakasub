#!/usr/bin/env node
// Copies into <dest>/node_modules only what the bundled server loads at runtime: the packages
// vite.server.config.mts keeps external (they ship a binary) and their dependencies, as resolved
// by the lockfile already installed in node_modules. Everything else is bundled in out/server.
//   node scripts/docker-runtime-modules.mjs /runtime
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dest = process.argv[2]
if (!dest) {
  console.error('uso: node scripts/docker-runtime-modules.mjs <destino>')
  process.exit(2)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

// Same list as SERVER_RUNTIME_PACKAGES in vite.server.config.mts.
const packages = ['@libsql/client', '7zip-bin']
// The image is linux/amd64 glibc: other platforms' binaries are dead weight (even when
// ensure-native-targets.mjs installed foreign @libsql/* packages locally).
const drop = [
  'node_modules/@libsql/linux-x64-musl',
  'node_modules/@libsql/win32-x64-msvc',
  'node_modules/@libsql/darwin-x64',
  'node_modules/@libsql/darwin-arm64',
  'node_modules/7zip-bin/win',
  'node_modules/7zip-bin/mac',
  'node_modules/7zip-bin/linux/arm',
  'node_modules/7zip-bin/linux/arm64',
  'node_modules/7zip-bin/linux/ia32'
]

const selector = packages.map((p) => `[name="${p}"], [name="${p}"] *`).join(', ')
const found = JSON.parse(
  execFileSync(npm, ['query', selector], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
)
const locations = [...new Set(found.map((n) => n.location))]
  .filter((l) => !l.startsWith('node_modules/@types/') && l !== 'node_modules/undici-types')
  .filter((l) => !drop.includes(l))
  .sort()
for (const name of packages)
  if (!locations.includes(`node_modules/${name}`))
    throw new Error(`${name} não está instalado: rode npm ci antes`)

const out = resolve(dest)
for (const loc of locations)
  cpSync(join(root, loc), join(out, loc), { recursive: true, dereference: true })
for (const loc of drop) rmSync(join(out, loc), { recursive: true, force: true })
console.log(`${locations.length} pacotes copiados para ${join(out, 'node_modules')}:`)
for (const loc of locations) console.log(`  ${loc.slice('node_modules/'.length)}`)
