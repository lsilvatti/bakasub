import type { Dirent } from 'node:fs'
import { readdir as fsReaddir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { SubtitleTextFormat } from '../../shared/ipc-contract'
import { logger, type ScopedLogger } from '../logging/logger'
import { languageNameToTag } from './language-names'
import { canonicalTag, toBcp47 } from './languages'
import { outputNames } from './naming'

const SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set(['.srt', '.ass', '.ssa', '.vtt'])

const IGNORED_LANG_TOKENS = new Set(['', 'und', 'mul', 'zxx', 'mis'])
const LANG_TOKEN_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i
const TRACK_INDEX_RE = /^\d{1,2}$/
const KNOWN_DISPLAY = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

/** Tag que marca uma legenda gerada pelo BakaSub (`<base>.<lang>.bakasub.srt`). */
const BAKASUB_TAG = 'bakasub'

export interface ParsedLooseSubtitle {
  format: SubtitleTextFormat
  language: string | null
  forced: boolean
  sdh: boolean
}

/**
 * Normalizes a filename language token (ISO 639-1, ISO 639-2, `pob`, `pt_BR`, `es-419`,
 * `zh-Hans`, or a language name such as `Portuguese`, `Brazilian`, `ptbr`) into a canonical BCP-47 tag, or `null` if the token is not a known language.
 */
export function normalizeSubtitleLangToken(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (IGNORED_LANG_TOKENS.has(lower)) return null

  const exactIso = toBcp47(lower)
  if (exactIso) return exactIso

  const byName = languageNameToTag(trimmed)
  if (byName) return byName

  if (!LANG_TOKEN_RE.test(trimmed)) return null
  const hyphenated = trimmed.replace(/_/g, '-')
  const parts = hyphenated.split('-')
  const primaryLower = parts[0].toLowerCase()

  const mappedPrimary = toBcp47(primaryLower)
  if (mappedPrimary) {
    if (parts.length === 1) return mappedPrimary
    const rest = parts.slice(1).join('-')
    return canonicalTag(`${mappedPrimary.split('-')[0]}-${rest}`) ?? null
  }

  if (!KNOWN_DISPLAY.of(primaryLower)) return null
  return canonicalTag(hyphenated) ?? null
}

/**
 * Parses a loose subtitle filename against the video base name (`<base>.<lang>[.forced|.sdh].ext`
 * or `<base>[.forced|.sdh].ext` without language). Returns `null` when the file does not belong
 * to `videoBase` or carries unrecognized suffix tokens.
 */
export function parseLooseSubtitleFilename(
  fileName: string,
  videoBase: string
): ParsedLooseSubtitle | null {
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx <= 0) return null

  const ext = fileName.slice(dotIdx).toLowerCase()
  if (!SUBTITLE_EXTENSIONS.has(ext)) return null
  const format = ext.slice(1) as SubtitleTextFormat

  const stem = fileName.slice(0, dotIdx)
  const stemLower = stem.toLowerCase()
  const baseLower = videoBase.toLowerCase()

  if (stemLower === baseLower) {
    return { format, language: null, forced: false, sdh: false }
  }

  if (stemLower.length <= baseLower.length) return null
  if (!stemLower.startsWith(baseLower) || stem[baseLower.length] !== '.') return null

  const rawSuffix = stem.slice(videoBase.length + 1)
  if (!rawSuffix) return null

  const tokens = rawSuffix.split('.')
  if (tokens.some((t) => t.length === 0)) return null

  // Disambiguate `.hi.` (Hindi vs Hearing Impaired): treat as SDH when another language is present.
  const hasOtherLang = tokens.some(
    (t) => t.toLowerCase() !== 'hi' && normalizeSubtitleLangToken(t) !== null
  )

  let language: string | null = null
  let forced = false
  let sdh = false
  let hasTrackIndex = false
  let sawMeaningfulToken = false

  for (const token of tokens) {
    const lower = token.toLowerCase()

    if (lower === 'forced') {
      forced = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'sdh' || lower === 'cc') {
      sdh = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'hi' && hasOtherLang) {
      sdh = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'default' || lower === 'full' || lower === 'bakasub') {
      sawMeaningfulToken = true
      continue
    }
    if (IGNORED_LANG_TOKENS.has(lower)) {
      sawMeaningfulToken = true
      continue
    }
    if (TRACK_INDEX_RE.test(token)) {
      hasTrackIndex = true
      continue
    }

    const lang = normalizeSubtitleLangToken(token)
    if (!lang) return null
    if (language !== null && language !== lang) return null
    language = lang
    sawMeaningfulToken = true
  }

  if (hasTrackIndex && !sawMeaningfulToken) return null

  return { format, language, forced, sdh }
}

/** Legenda solta ao lado do vídeo, pronta para entrar na seleção de faixas. */
export interface LooseSubtitleCandidate {
  /** Caminho absoluto do arquivo. */
  path: string
  format: SubtitleTextFormat
  /** Tag BCP-47 canônica, ou `null` quando o nome não traz idioma. */
  language: string | null
  forced: boolean
  sdh: boolean
  /** Saída de uma execução anterior do BakaSub: nunca é fonte de tradução. */
  bakasubOutput: boolean
}

type ReaddirEntry = Dirent | string

export interface DiscoverLooseSubtitlesOptions {
  /** Idioma de destino da tradução: `<base>.<destino>.<ext>` é o nome que o app gera. */
  targetLang?: string
  /**
   * Confinamento de caminho (modo servidor: `VolumeRoots.resolve`). Devolve o caminho real ou
   * lança quando está fora das raízes; nada fora delas é listado.
   */
  confine?: (path: string) => Promise<string>
  readdir?: (dir: string) => Promise<readonly ReaddirEntry[]>
  log?: Pick<ScopedLogger, 'warn'>
}

/** `<base>.<lang>.bakasub.srt`: a tag pode vir em qualquer posição depois do nome-base. */
function hasBakasubTag(fileName: string, videoBase: string): boolean {
  const stem = fileName.slice(0, fileName.lastIndexOf('.'))
  return stem
    .slice(videoBase.length + 1)
    .split('.')
    .some((t) => t.toLowerCase() === BAKASUB_TAG)
}

/**
 * Legendas soltas compatíveis na pasta do vídeo: só o diretório pai (sem recursão), só
 * `.srt/.ass/.ssa/.vtt` cujo nome-base é o do vídeo. Falha de leitura (permissão, NAS fora) ou
 * pasta fora das raízes dá lista vazia + log: o probe nunca cai por causa disto.
 */
export async function discoverLooseSubtitles(
  videoPath: string,
  opts: DiscoverLooseSubtitlesOptions = {}
): Promise<LooseSubtitleCandidate[]> {
  const readdir = opts.readdir ?? ((dir) => fsReaddir(dir, { withFileTypes: true }))
  const log = opts.log ?? logger.jobs
  const videoName = basename(videoPath)
  const videoBase = basename(videoName, extname(videoName))
  if (!videoBase) return []

  let dir: string
  let names: string[]
  try {
    const parent = videoPath.slice(0, videoPath.length - videoName.length) || '.'
    dir = opts.confine ? await opts.confine(parent) : parent
    const entries = await readdir(dir)
    names = entries
      .filter((e) => typeof e === 'string' || e.isFile() || e.isSymbolicLink())
      .map((e) => (typeof e === 'string' ? e : e.name))
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'UNKNOWN'
    const reason = err instanceof Error && code === 'UNKNOWN' ? err.message : code
    log.warn(`cannot list loose subtitles next to ${videoPath} (${reason})`)
    return []
  }

  const found: LooseSubtitleCandidate[] = []
  for (const name of names.sort(compareNames)) {
    if (name === videoName) continue
    const parsed = parseLooseSubtitleFilename(name, videoBase)
    if (!parsed) continue
    const path = join(dir, name)
    if (opts.confine) {
      try {
        await opts.confine(path)
      } catch {
        log.warn(`ignoring loose subtitle outside the allowed folders: ${name}`)
        continue
      }
    }
    // Nome gravado por `write.step` (`outputNames.subtitle`): a extensão depende da faixa de origem.
    const generated =
      opts.targetLang !== undefined &&
      stemLower(name) === stemLower(outputNames.subtitle(videoPath, opts.targetLang, 'srt'))
    found.push({
      path,
      ...parsed,
      bakasubOutput: generated || hasBakasubTag(name, videoBase)
    })
  }
  return found
}

const stemLower = (name: string): string => name.slice(0, name.lastIndexOf('.')).toLowerCase()

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const compareNames = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : 1)
