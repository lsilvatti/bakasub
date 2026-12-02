import { Outlet, useRouterState } from '@tanstack/react-router'
import { Backdrop, BackdropProvider } from '@renderer/components/media/backdrop'
import { ErrorBoundary } from '@renderer/components/common/error-boundary'
import { ToolsNotice } from '@renderer/components/sidecars/tools-notice'
import { Sidebar } from './sidebar'
import { StatusBar } from './status-bar'
import { TmdbInvite } from './tmdb-invite'

export function AppShell(): React.JSX.Element {
  const path = useRouterState({ select: (s) => s.location.pathname })
  return (
    <div className="flex h-screen flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <ToolsNotice />
          <TmdbInvite visible={path === '/translate' || path === '/queue'} />
          <BackdropProvider>
            {(backdrop) => (
              <div className="relative min-h-0 flex-1">
                <Backdrop url={backdrop} />
                <main className="absolute inset-0 overflow-auto [scrollbar-gutter:stable]">
                  {/* Per page: a broken screen keeps the sidebar and status bar usable. */}
                  <ErrorBoundary resetKey={path}>
                    <Outlet />
                  </ErrorBoundary>
                </main>
              </div>
            )}
          </BackdropProvider>
        </div>
      </div>
      <StatusBar />
    </div>
  )
}
