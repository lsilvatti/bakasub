import { DatabaseSchemaMismatchError } from '../database/init'
import type { ConsentLanguage } from './sidecar-consent-text'

interface Paths {
  dbPath: string
  logPath: string
}

const TEXT: Record<
  ConsentLanguage,
  {
    title: string
    newerDatabase: (p: Paths) => string
    devDatabase: (p: Paths, detail: string) => string
    other: (p: Paths, message: string) => string
  }
> = {
  en: {
    title: 'BakaSub could not start',
    newerDatabase: ({ logPath }) =>
      `The database was created by a newer version of BakaSub, or it was changed outside the app.\n\nInstall the latest version. Details are in ${logPath}.`,
    devDatabase: ({ dbPath }, detail) =>
      `The development database does not match this version (${detail}). This happens after migration 0000 was regenerated.\n\nDelete ${dbPath}* and start the app again.`,
    other: ({ logPath }, message) =>
      `${message}\n\nTry opening BakaSub again. Details are in ${logPath}.`
  },
  'pt-BR': {
    title: 'O BakaSub não conseguiu abrir',
    newerDatabase: ({ logPath }) =>
      `O banco de dados foi criado por uma versão mais nova do BakaSub ou foi alterado fora do app.\n\nInstale a versão mais recente. Os detalhes estão em ${logPath}.`,
    devDatabase: ({ dbPath }, detail) =>
      `O banco de desenvolvimento não corresponde a esta versão (${detail}). Isso acontece depois que a migration 0000 é gerada de novo.\n\nApague ${dbPath}* e abra o app outra vez.`,
    other: ({ logPath }, message) =>
      `${message}\n\nTente abrir o BakaSub de novo. Os detalhes estão em ${logPath}.`
  }
}

/** Text of the native dialog shown when startup fails (no window exists yet). */
export function bootFailureMessage(
  err: unknown,
  o: Paths & { packaged: boolean; lang: ConsentLanguage }
): { title: string; body: string } {
  const t = TEXT[o.lang]
  if (err instanceof DatabaseSchemaMismatchError) {
    const body = o.packaged ? t.newerDatabase(o) : t.devDatabase(o, err.detail)
    return { title: t.title, body }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { title: t.title, body: t.other(o, message) }
}
