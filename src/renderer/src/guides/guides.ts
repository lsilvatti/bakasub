import { APP_LANGUAGES, type AppLanguage } from '@shared/ipc-contract'
import { resolveAppLanguage } from '@renderer/i18n/language'

/**
 * Guides bundled into the app (the repository is private, so GitHub links are not usable).
 * One file per guide and language: `guides/<lang>/<id>.md`. English is the source and fallback.
 */
const files = import.meta.glob<string>('./*/*.md', {
  query: '?raw',
  import: 'default',
  eager: true
})

export const GUIDE_IDS = [
  'choosing-models',
  'openrouter-key',
  'opensubtitles-key',
  'openrouter-limits',
  'tmdb-key'
] as const
export type GuideId = (typeof GUIDE_IDS)[number]

/** Guides exist in every app language (the test enforces it). */
export const GUIDE_LANGS = APP_LANGUAGES
export type GuideLang = AppLanguage
const FALLBACK: GuideLang = 'en'

const path = (lang: GuideLang, id: GuideId): string => `./${lang}/${id}.md`

export const resolveGuideLang = resolveAppLanguage

export interface Guide {
  readonly id: GuideId
  /** Actual language served (may be the fallback). */
  readonly lang: GuideLang
  readonly markdown: string
}

export function getGuide(id: GuideId, appLang: string | undefined): Guide {
  const lang = resolveGuideLang(appLang)
  const markdown = files[path(lang, id)]
  if (markdown !== undefined) return { id, lang, markdown }
  return { id, lang: FALLBACK, markdown: files[path(FALLBACK, id)] ?? '' }
}

/**
 * Maps relative cross-guide links (e.g. `./openrouter-limits.md`) to a `GuideId` for in-app
 * navigation. Other links are treated as external (`app:open-external`) or ignored.
 */
export function guideIdFromHref(href: string): GuideId | null {
  const m = /^(?:\.\/)?([a-z0-9-]+)\.md(?:#.*)?$/.exec(href)
  return m && (GUIDE_IDS as readonly string[]).includes(m[1]) ? (m[1] as GuideId) : null
}

/** Test helper: bundled `.md` paths keyed by relative path. */
export const guideFiles = (): readonly string[] => Object.keys(files)
