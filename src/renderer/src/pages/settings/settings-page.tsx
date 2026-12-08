import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ScrollText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import { useIntegrationsEnabled } from '@renderer/data/app'
import { AboutSection } from './about-section'
import { AdvancedSection } from './advanced-section'
import { GeneralSection } from './general-section'
import { IntegrationsSection } from './integrations-section'
import { KeysSection } from './keys-section'
import { resolveTab } from './tabs'
import { TranslationSection } from './translation-section'

const TABS = [
  ['general', GeneralSection],
  ['translation', TranslationSection],
  ['keys', KeysSection],
  ['integrations', IntegrationsSection],
  ['advanced', AdvancedSection],
  ['about', AboutSection]
] as const

export function SettingsPage(): React.JSX.Element {
  const { t } = useTranslation()
  const integrationsEnabled = useIntegrationsEnabled()
  // The tab lives in the URL, so the status bar (and anything else) can link to one.
  const { tab, subtab } = useSearch({ from: '/shell/settings' })
  const navigate = useNavigate({ from: '/settings' })
  const current = resolveTab(tab, { integrationsEnabled })
  const tabsListRef = useRef<HTMLDivElement>(null)
  // An old link keeps working and the address bar moves to the new tab.
  useEffect(() => {
    if (tab !== undefined && tab !== current) {
      void navigate({ search: { tab: current }, replace: true })
    }
  }, [tab, current, navigate])
  useEffect(() => {
    const active = tabsListRef.current?.querySelector<HTMLElement>('[data-state="active"]')
    active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [current])
  return (
    <div className="mx-auto grid max-w-3xl gap-5 px-3 py-4 sm:px-6 sm:py-7">
      <h1 className="text-xl font-semibold tracking-tight">{t('pages.settings.title')}</h1>
      <Tabs
        value={current}
        onValueChange={(v) => void navigate({ search: { tab: v }, replace: true })}
        className="grid min-w-0 gap-5"
      >
        <TabsList
          ref={tabsListRef}
          className="max-w-full flex-nowrap overflow-x-auto scroll-smooth [scrollbar-width:none] sm:overflow-visible [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map(([id]) =>
            !integrationsEnabled && id === 'integrations' ? null : (
              <TabsTrigger
                key={id}
                value={id}
                className="mb-0 shrink-0 whitespace-nowrap sm:-mb-px"
              >
                {t(`settings.tabs.${id}`)}
              </TabsTrigger>
            )
          )}
        </TabsList>
        {TABS.map(([id, Section]) =>
          !integrationsEnabled && id === 'integrations' ? null : (
            <TabsContent
              key={id}
              value={id}
              className="min-w-0 rounded-md border bg-card/92 p-3.5 sm:p-5"
            >
              {id === 'integrations' ? <IntegrationsSection initialSubtab={subtab} /> : <Section />}
              {id === 'about' ? (
                <Button asChild className="mt-4">
                  <Link to="/logs">
                    <ScrollText aria-hidden />
                    {t('settings.about.logs')}
                  </Link>
                </Button>
              ) : null}
            </TabsContent>
          )
        )}
      </Tabs>
    </div>
  )
}
