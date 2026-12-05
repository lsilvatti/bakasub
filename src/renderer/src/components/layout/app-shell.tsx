import { Outlet, useRouterState } from '@tanstack/react-router'
import { Backdrop, BackdropProvider } from '@renderer/components/media/backdrop'
import { useHistoryBackdrop } from '@renderer/components/media/history-backdrop'
import { ErrorBoundary } from '@renderer/components/common/error-boundary'
import { ToolsNotice } from '@renderer/components/sidecars/tools-notice'
import { Sidebar } from './sidebar'
import { StatusBar } from './status-bar'
import { TmdbInvite } from './tmdb-invite'
import { cn } from '@renderer/lib/utils'

/**
 * Pages that fill the height and scroll inside their own panes: `main` never scrolls there, so
 * a reserved scrollbar gutter would only add space on the right.
 */
const OWN_SCROLL = new Set(['/queue', '/series', '/movies'])

export function AppShell(): React.JSX.Element {
  const path = useRouterState({ select: (s) => s.location.pathname })
  // Screens without their own artwork fall back, dimmed, to a title from the queue history.
  const history = useHistoryBackdrop()
  return (
    <BackdropProvider>
      {(backdrop) => (
        // The artwork fills the whole window: the floating sidebar and the status bar sit on it.
        <div className="relative flex h-screen flex-col">
          <Backdrop url={backdrop ?? history} dim={!backdrop} />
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
