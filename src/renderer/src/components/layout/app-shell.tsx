import { useState } from 'react'
import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import { Languages, ListOrdered, Menu } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Backdrop, BackdropProvider } from '@renderer/components/media/backdrop'
import { useHistoryBackdrop } from '@renderer/components/media/history-backdrop'
import { ErrorBoundary } from '@renderer/components/common/error-boundary'
import { ToolsNotice } from '@renderer/components/sidecars/tools-notice'
import { Button } from '@renderer/components/ui/button'
import { NAV, type PageKey } from '@renderer/app/pages'
import { Sidebar, SidebarDrawer } from './sidebar'
import { StatusBar } from './status-bar'
import { TmdbInvite } from './tmdb-invite'
import { useNavAlerts } from './use-nav-alerts'
import { cn } from '@renderer/lib/utils'

/**
 * Pages that fill the height and scroll inside their own panes: `main` never scrolls there, so
 * a reserved scrollbar gutter would only add space on the right.
 */
const OWN_SCROLL = new Set(['/queue', '/series', '/movies'])

type MobileTitleKey = `nav.${Exclude<PageKey, 'logs'>}` | 'pages.logs.title' | 'appName'

function pageTitleKey(path: string): MobileTitleKey {
  const seg = path.split('/').filter(Boolean)[0]
  const found = NAV.find((n) => n.page === seg)
  if (found) return `nav.${found.page}`
  if (seg === 'logs') return 'pages.logs.title'
  return 'appName'
}

function MobileHeader({
  path,
  drawerOpen,
  onOpenMenu
}: {
  path: string
  drawerOpen: boolean
  onOpenMenu: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { needsYou, updateReady } = useNavAlerts()
  const onTranslate = path === '/translate'
  const showDot = needsYou > 0 || updateReady

  return (
    <header className="relative m-2 mb-0 flex h-12 shrink-0 items-center justify-between gap-2 rounded-md border bg-card/90 px-3 shadow-lg shadow-black/30 backdrop-blur-md md:hidden">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          className="relative size-10 shrink-0 p-0 text-foreground"
          aria-label={t('nav.openMenu')}
          aria-expanded={drawerOpen}
          title={t('nav.openMenu')}
          onClick={onOpenMenu}
        >
          <Menu className="size-5" aria-hidden />
          {showDot ? (
            <span
              aria-hidden
              className={cn(
                'absolute top-2 right-2 size-2 rounded-full',
                needsYou > 0 ? 'bg-warning' : 'bg-primary'
              )}
            />
          ) : null}
          {needsYou > 0 ? (
            <span className="sr-only">{t('nav.needsYou', { count: needsYou })}</span>
          ) : null}
          {updateReady ? <span className="sr-only">{t('status.update')}</span> : null}
        </Button>
        <span className="min-w-0 truncate text-sm font-semibold text-foreground">
          {t(pageTitleKey(path))}
        </span>
      </div>

      {onTranslate ? (
        <Link
          to="/queue"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ListOrdered className="size-4" aria-hidden />
          <span>{t('nav.queue')}</span>
          {needsYou > 0 ? (
            <span
              aria-label={t('nav.needsYou', { count: needsYou })}
              className="rounded-md bg-warning/20 px-1.5 text-[11px] text-warning tabular-nums"
            >
              {needsYou}
            </span>
          ) : null}
        </Link>
      ) : (
        <Link
          to="/translate"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Languages className="size-4" aria-hidden />
          <span>{t('nav.translate')}</span>
        </Link>
      )}
    </header>
  )
}

export function AppShell(): React.JSX.Element {
  const path = useRouterState({ select: (s) => s.location.pathname })
  const [openedAtPath, setOpenedAtPath] = useState<string | null>(null)
  const drawerOpen = openedAtPath === path
  const setDrawerOpen = (open: boolean): void => setOpenedAtPath(open ? path : null)
  // Screens without their own artwork fall back, dimmed, to a title from the queue history.
  const history = useHistoryBackdrop()

  return (
    <BackdropProvider>
      {(backdrop) => (
        // The artwork fills the whole window: the floating sidebar, mobile header and status bar sit on it.
        <div className="relative flex h-dvh flex-col">
          <Backdrop url={backdrop ?? history} dim={!backdrop} />
          <MobileHeader
            path={path}
            drawerOpen={drawerOpen}
            onOpenMenu={() => setDrawerOpen(true)}
          />
          <SidebarDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
          <div className="relative flex min-h-0 flex-1">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <ToolsNotice />
              <TmdbInvite visible={path === '/translate' || path === '/queue'} />
              <div className="relative min-h-0 flex-1">
                <main
                  // Named for the page change crossfade (`defaultViewTransition` in the router).
                  className={cn(
                    'absolute inset-0 overflow-auto [view-transition-name:page]',
                    !OWN_SCROLL.has(path) && '[scrollbar-gutter:stable]'
                  )}
                >
                  {/* Per page: a broken screen keeps the sidebar and status bar usable. */}
                  <ErrorBoundary resetKey={path}>
                    <Outlet />
                  </ErrorBoundary>
                </main>
              </div>
            </div>
          </div>
          <StatusBar />
        </div>
      )}
    </BackdropProvider>
  )
}
