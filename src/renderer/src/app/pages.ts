import {
  Cpu,
  FileDown,
  Bookmark,
  Combine,
  ListOrdered,
  Settings,
  Languages as TranslateIcon,
  type LucideIcon
} from 'lucide-react'

export const PAGES = [
  'translate',
  'extract',
  'mux',
  'queue',
  'presets',
  'models',
  'logs',
  'settings'
] as const
export type PageKey = (typeof PAGES)[number]

/**
 * Sidebar order and grouping, in the order of use: Translate, Queue, Extract, Mux, Presets, Models,
 * Settings. `main` is Translate: the core of BakaSub, shown on its own. `logs` is a page without a
 * sidebar entry: Settings → About and each job's "Show logs" open it.
 */
export const NAV: readonly {
  group: 'main' | 'work' | 'manage'
  page: Exclude<PageKey, 'logs'>
  icon: LucideIcon
}[] = [
  { group: 'main', page: 'translate', icon: TranslateIcon },
  { group: 'work', page: 'queue', icon: ListOrdered },
  { group: 'work', page: 'extract', icon: FileDown },
  { group: 'work', page: 'mux', icon: Combine },
  { group: 'manage', page: 'presets', icon: Bookmark },
  { group: 'manage', page: 'models', icon: Cpu },
  { group: 'manage', page: 'settings', icon: Settings }
]
