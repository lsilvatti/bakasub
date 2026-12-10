// Garante os binários nativos do libsql de outras plataformas para builds cruzados.
// O npm só instala optionalDependencies compatíveis com o host; aqui forçamos as demais.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TARGETS = {
  linux: ['linux-x64-gnu'],
  win: ['win32-x64-msvc']
}

const requested = process.argv.slice(2)
if (requested.length === 0) {
  console.error(
    `uso: node scripts/ensure-native-targets.mjs <${Object.keys(TARGETS).join('|')}>...`
  )
  process.exit(2)
}

const unknown = requested.filter((t) => !(t in TARGETS))
if (unknown.length > 0) {
  console.error(
    `alvo desconhecido: ${unknown.join(', ')} (use: ${Object.keys(TARGETS).join(', ')})`
  )
  process.exit(2)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const wanted = [...new Set(requested.flatMap((t) => TARGETS[t]))]
const { version } = JSON.parse(readFileSync(join(root, 'node_modules/libsql/package.json'), 'utf8'))

function hasVersion(pkgDir, expected) {
  try {
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    return pkg.version === expected
  } catch {
    return false
  }
}

const missing = wanted.filter((t) => !hasVersion(join(root, 'node_modules/@libsql', t), version))

if (missing.length) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  console.log(`[native-targets] instalando: ${missing.join(', ')} @${version}`)
  execFileSync(
    npm,
    [
      'install',
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--force',
      ...missing.map((t) => `@libsql/${t}@${version}`)
    ],
    { cwd: root, stdio: 'inherit' }
  )
}
