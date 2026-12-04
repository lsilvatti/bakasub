export const TAB_IDS = [
  'general',
  'translation',
  'keys',
  'integrations',
  'advanced',
  'about'
] as const
export type TabId = (typeof TAB_IDS)[number]

/** Tabs that moved: links, notifications and bookmarks made before the reorganization. */
const LEGACY_TABS: Record<string, TabId> = { cache: 'translation', tools: 'advanced' }

/** The tab a `?tab=` value opens: current ids as they are, old ones mapped, anything else General. */
export function resolveTab(tab: string | undefined): TabId {
  if (tab === undefined) return 'general'
  if (Object.hasOwn(LEGACY_TABS, tab)) return LEGACY_TABS[tab]
  return TAB_IDS.find((id) => id === tab) ?? 'general'
}
