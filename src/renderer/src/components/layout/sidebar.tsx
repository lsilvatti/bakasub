import { useSyncExternalStore } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Link } from '@tanstack/react-router'
import { LogOut, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NAV, type PageKey } from '@renderer/app/pages'
import logo from '@renderer/assets/logo.svg'
import { Button } from '@renderer/components/ui/button'
import { Dialog } from '@renderer/components/ui/dialog'
import { useIntegrationsEnabled } from '@renderer/data/app'
import { useIntegration } from '@renderer/data/integrations'
import { isWebApp } from '@renderer/lib/runtime'
import { cn } from '@renderer/lib/utils'
import { authSession } from '@renderer/web/auth'
import { useNavAlerts } from './use-nav-alerts'

function SidebarNav({ onNavigate }: { onNavigate?: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  // Method `none` has nothing to sign out of.
  const signOut = useSyncExternalStore(authSession.subscribe, authSession.currentMethod) === 'forms'
  const { needsYou, updateReady } = useNavAlerts()
  const integrationsEnabled = useIntegrationsEnabled()
  const sonarrEnabled = Boolean(
    useIntegration('sonarr', { enabled: integrationsEnabled }).data?.enabled
  )
  const radarrEnabled = Boolean(
    useIntegration('radarr', { enabled: integrationsEnabled }).data?.enabled
  )
  const main = NAV.find((n) => n.group === 'main')!

  const isNavVisible = (page: Exclude<PageKey, 'logs'>): boolean => {
    if (page === 'series') return integrationsEnabled && sonarrEnabled
    if (page === 'movies') return integrationsEnabled && radarrEnabled
    return true
  }

  return (
    <>
      <nav aria-label={t('nav.menu')} className="grid gap-5 px-2.5">
        {/* Translate is the core of the app: on its own and larger. Border and gradient only while active; otherwise a plain outlined item. */}
        <Link
          to={`/${main.page}`}
          onClick={onNavigate}
          className="group flex items-center gap-3 rounded-md border px-3 py-2.5 text-[15px] transition-colors"
          activeProps={{
            className:
              'border-primary bg-linear-to-r from-primary-soft/70 to-transparent font-semibold text-foreground'
          }}
          inactiveProps={{
            className:
              'border-border font-medium text-muted-foreground hover:bg-accent hover:text-foreground'
          }}
        >
          {({ isActive }) => (
            <>
              <main.icon
                className={cn('size-5', isActive ? 'text-primary' : 'text-muted-foreground')}
                aria-hidden
              />
              <span
                className={cn(
                  isActive && 'bg-linear-to-r from-primary to-violet bg-clip-text text-transparent'
                )}
              >
                {t(`nav.${main.page}`)}
              </span>
            </>
          )}
        </Link>

        {(['library', 'work', 'manage'] as const).map((group) => {
          const items = NAV.filter((n) => n.group === group && isNavVisible(n.page))
          if (items.length === 0) return null
          return (
            <div key={group} className="grid gap-1">
              <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                {t(`nav.${group}`)}
              </p>
              {items.map(({ page, icon: Icon }) => (
                <Link
                  key={page}
                  to={`/${page}`}
                  onClick={onNavigate}
                  className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  activeProps={{
                    className:
                      'bg-primary-soft font-medium text-primary hover:bg-primary-soft hover:text-primary'
                  }}
                >
                  <Icon className="size-4" aria-hidden />
                  <span className="flex-1">{t(`nav.${page}`)}</span>
                  {page === 'settings' && updateReady && (
                    <span
                      role="img"
                      aria-label={t('status.update')}
                      title={t('status.update')}
                      className="size-2 rounded-full bg-primary"
                    />
                  )}
                  {page === 'queue' && needsYou > 0 && (
                    <span
                      title={t('nav.needsYou', { count: needsYou })}
                      aria-label={t('nav.needsYou', { count: needsYou })}
                      className="rounded-md bg-warning/20 px-1.5 text-[11px] text-warning tabular-nums"
                    >
                      {needsYou}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )
        })}
      </nav>
      {isWebApp() && signOut ? (
        <div className="mt-auto px-2.5 pt-4 pb-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground"
            onClick={() => {
              onNavigate?.()
              void authSession.logout()
            }}
          >
            <LogOut aria-hidden />
            {t('auth.logout')}
          </Button>
        </div>
      ) : null}
    </>
  )
}

export function Sidebar(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    // Floats over the artwork on desktop: inset from the window edges, ~90% opaque so the nav stays legible.
    <aside className="m-2 mr-0 hidden w-56 shrink-0 flex-col overflow-y-auto rounded-md border bg-card/90 shadow-lg shadow-black/30 backdrop-blur-md [view-transition-name:sidebar] md:flex">
      <div className="px-2.5 pt-4 pb-4">
        <img src={logo} alt={t('appName')} className="block h-auto w-full" draggable={false} />
      </div>
      <SidebarNav />
    </aside>
  )
}

/** Left-edge mobile drawer reusing the same navigation groups and indicators as `Sidebar`. */
export function SidebarDrawer({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-[state=closed]:animate-overlay-out data-[state=open]:animate-overlay-in md:hidden" />
        <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(17rem,85vw)] flex-col overflow-y-auto border-r bg-card/95 pb-4 shadow-2xl backdrop-blur-md outline-none [--slide-x:-100%] data-[state=closed]:animate-slide-out data-[state=open]:animate-slide-in md:hidden">
          <DialogPrimitive.Title className="sr-only">{t('nav.menu')}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {t('appName')}
          </DialogPrimitive.Description>
          <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-4">
            <img src={logo} alt={t('appName')} className="h-8 w-auto" draggable={false} />
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                variant="ghost"
                className="size-10 shrink-0 p-0 text-muted-foreground hover:text-foreground"
                aria-label={t('actions.close')}
              >
                <X className="size-5" aria-hidden />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <SidebarNav onNavigate={() => onOpenChange(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </Dialog>
  )
}
