import type { TranslationKey } from '../i18n'
import type { IconName } from './icons'

/** Same item shape for every icon + title + body list on the page. */
export interface ContentItem {
  id: string
  icon: IconName
  title: TranslationKey
  body: TranslationKey
}

/** A feature card leads with a short piece of real subtitle material (`sample`, monospace). */
export interface FeatureItem extends ContentItem {
  sample: TranslationKey
}

/**
 * The README "What it does" list, in reading order (translation and the MKV workflow live in the lead
 * and the pipeline; privacy has its own section). Eight cards: a full 4 × 2 grid.
 */
export const features = [
  feature('cost', 'receipt'),
  feature('memory', 'database'),
  feature('opensubtitles', 'search'),
  feature('tmdb', 'film'),
  feature('presets', 'book'),
  feature('batch', 'layers'),
  feature('tags', 'braces'),
  feature('clean', 'eraser')
] as const satisfies readonly FeatureItem[]

function feature<
  Id extends 'cost' | 'memory' | 'opensubtitles' | 'tmdb' | 'presets' | 'batch' | 'tags' | 'clean'
>(id: Id, icon: IconName): FeatureItem {
  return {
    id,
    icon,
    title: `features.${id}.title`,
    body: `features.${id}.body`,
    sample: `features.${id}.sample`
  }
}

export const pipelineSteps = [
  {
    id: 'extract',
    icon: 'extract',
    title: 'pipeline.extract.title',
    body: 'pipeline.extract.body'
  },
  {
    id: 'translate',
    icon: 'translate',
    title: 'pipeline.translate.title',
    body: 'pipeline.translate.body'
  },
  { id: 'remux', icon: 'remux', title: 'pipeline.remux.title', body: 'pipeline.remux.body' }
] as const satisfies readonly ContentItem[]

export const privacyPoints = [
  { id: 'account', icon: 'user', title: 'privacy.account.title', body: 'privacy.account.body' },
  {
    id: 'telemetry',
    icon: 'signal',
    title: 'privacy.telemetry.title',
    body: 'privacy.telemetry.body'
  },
  { id: 'local', icon: 'key', title: 'privacy.local.title', body: 'privacy.local.body' }
] as const satisfies readonly ContentItem[]

export const privacySent = [
  'privacy.sent.openrouter',
  'privacy.sent.tmdb',
  'privacy.sent.opensubtitles',
  'privacy.sent.servers',
  'privacy.sent.github'
] as const satisfies readonly TranslationKey[]
