import { useEffect, useSyncExternalStore } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { I18nextProvider } from 'react-i18next'
import { useAppUpdateEvents, useIntegrationsEnabled } from '@renderer/data/app'
import { useIntegrationEvents } from '@renderer/data/integrations'
import { useJobEvents } from '@renderer/data/jobs'
import { useLibraryEvents } from '@renderer/data/library'
import { useSidecarEvents } from '@renderer/data/sidecars'
import { i18n } from '@renderer/i18n'
import { useLanguageSync } from '@renderer/i18n/use-language-sync'
import { ErrorBoundary } from '@renderer/components/common/error-boundary'
import { TooltipProvider } from '@renderer/components/ui/popover'
import { Toaster } from '@renderer/components/ui/toaster'
import { isWebApp } from '@renderer/lib/runtime'
import { useLibraryWizardEntry } from '@renderer/lib/library-wizard-handler'
import { authSession } from '@renderer/web/auth'
import { WebLoginPage } from '@renderer/web/login-page'
import { WebSetupPage } from '@renderer/web/setup-page'
import { useStreamResync } from '@renderer/web/use-stream-resync'
import { VolumeBrowserHost } from '@renderer/web/volume-browser'
import { UpdateDialog } from './update-dialog'
import { useNavigationEvents } from './navigation-events'
import type { AppRouter } from './router'

/** App-wide IPC event subscriptions (once, at the root). */
function EventBridge({
  queryClient,
  router
}: {
  queryClient: QueryClient
  router: AppRouter
}): null {
  const integrationsEnabled = useIntegrationsEnabled()
  useJobEvents(queryClient)
  useIntegrationEvents(queryClient, integrationsEnabled)
  useLibraryEvents(queryClient, integrationsEnabled)
  useSidecarEvents(queryClient)
  useNavigationEvents(router)
  useLibraryWizardEntry(queryClient, router, integrationsEnabled)
  useAppUpdateEvents(queryClient)
  useStreamResync(queryClient)
  useLanguageSync()
  return null
}

function WebAuthGate({
  queryClient,
  children
}: {
  queryClient: QueryClient
  children: React.ReactNode
}): React.JSX.Element | null {
  const status = useSyncExternalStore(authSession.subscribe, authSession.current)
  useEffect(() => {
    if (status === 'unknown') void authSession.check()
    if (status === 'unauthenticated' || status === 'setup') queryClient.clear()
  }, [status, queryClient])
  if (status === 'unknown') return null
  if (status === 'setup') return <WebSetupPage />
  if (status === 'unauthenticated') return <WebLoginPage />
  return <>{children}</>
}

export function App({
  queryClient,
  router
}: {
  queryClient: QueryClient
  router: AppRouter
}): React.JSX.Element {
  const shell = (
    <>
      <EventBridge queryClient={queryClient} router={router} />
      <ErrorBoundary>
        <RouterProvider router={router} />
      </ErrorBoundary>
      {isWebApp() ? <VolumeBrowserHost /> : <UpdateDialog router={router} />}
      <Toaster />
    </>
  )
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          {isWebApp() ? <WebAuthGate queryClient={queryClient}>{shell}</WebAuthGate> : shell}
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}
