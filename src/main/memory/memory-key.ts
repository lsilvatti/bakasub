import { createHash } from 'node:crypto'
import type { MediaRef } from '../../shared/ipc-contract'
import { PROMPT_RULES_VERSION } from '../llm/prompt-builder'

/** Canonical BCP-47 tag (`pt-br` -> `pt-BR`). Regional variants are distinct keys. Throws `RangeError`. */
export function canonicalLang(tag: string): string {
  const [canonical] = Intl.getCanonicalLocales(tag)
  if (!canonical) throw new RangeError(`Invalid language tag: ${tag}`)
  return canonical
}

/** JSON with sorted object keys; arrays preserve order (matching prompt order). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Hashes the prompt inputs that affect translation output: fixed System Prompt rules version
 * (`PROMPT_RULES_VERSION`), glossary, and preset style guidance. SHA-256 of canonical JSON
 * (never empty since the rules version is always included). Presets with identical glossary and
 * style share cache; temperature and media synopsis are excluded (the work is scoped separately
 * via `mediaScope`).
 */
export function promptHash(
  glossary: readonly unknown[],
  stylePrompt = '',
  rulesVersion: number = PROMPT_RULES_VERSION
): string {
  const style = stylePrompt.trim()
  return createHash('sha256')
    .update(canonicalJson({ glossary, rules: rulesVersion, style }), 'utf8')
    .digest('hex')
}

/**
 * Media scope for the cache key: `tmdb:<kind>:<id>` for the work (series or movie) pinned to the
 * job, excluding season/episode so other releases or episodes of the same series hit. When
 * unidentified, returns `''`, which only matches `''` (unscoped entries never match scoped jobs).
 */
export function mediaScope(
  ref: Pick<MediaRef, 'provider' | 'kind' | 'id'> | null | undefined
): string {
  return ref ? `${ref.provider}:${ref.kind}:${ref.id}` : ''
}
