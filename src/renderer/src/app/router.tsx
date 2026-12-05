import { Suspense } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import {
  createHashHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  type RouterHistory
} from '@tanstack/react-router'
import { AppShell } from '@renderer/components/layout/app-shell'
import { isIntegrationsFeatureEnabled } from '@renderer/data/app'
import { apiKeyStatusQuery, isOnboarded, settingsQuery } from '@renderer/data/settings'
import { PlaceholderPage } from '@renderer/pages/placeholder-page'
import { PAGES } from './pages'
import { MovieDetailScreen, SCREENS, SeriesDetailScreen, WelcomeScreen } from './screens'

export interface RouterContext {
  queryClient: QueryClient
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet })

/** Loads what the onboarding decision needs; an IPC failure never locks the user out. */
async function onboarded(qc: QueryClient): Promise<boolean> {
  try {
    const [key, settings] = await Promise.all([
      qc.ensureQueryData(apiKeyStatusQuery),
      qc.ensureQueryData(settingsQuery)
    ])
    return isOnboarded(key, settings)
  } catch {
    return true
  }
}

/** Everything with the sidebar. Until the key, default model and language exist: `/welcome`. */
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  component: AppShell,
  beforeLoad: async ({ context }) => {
    if (!(await onboarded(context.queryClient))) throw redirect({ to: '/welcome' })
  }
})

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/welcome',
  component: () => (
    <Suspense fallback={null}>
      <WelcomeScreen />
    </Suspense>
  ),
  loader: ({ context }) => onboarded(context.queryClient)
})

const indexRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/translate' })
  }
})

/** The Languages page moved into Settings → Translation; old links and bookmarks land there. */
const legacyLanguagesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/languages',
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { tab: 'translation' }, replace: true })
  }
})

const LIBRARY_PAGES = new Set(['series', 'movies'])

const pageRoutes = PAGES.map((page) =>
  createRoute({
    getParentRoute: () => shellRoute,
    path: `/${page}`,
    ...(LIBRARY_PAGES.has(page)
      ? {
          beforeLoad: async ({ context }: { context: RouterContext }) => {
            if (!(await isIntegrationsFeatureEnabled(context.queryClient))) {
              throw redirect({ to: '/translate', replace: true })
            }
          }
        }
      : {}),
    // `?job=` selects a job (queue, logs); `?tab=` and `?subtab=` open a Settings tab/subtab;
    // `?batch=` opens a batch on Translate. Others ignore them.
    validateSearch: (
      search: Record<string, unknown>
    ): { job?: string; tab?: string; subtab?: string; batch?: string } => ({
      ...(typeof search.job === 'string' ? { job: search.job } : {}),
      ...(typeof search.tab === 'string' ? { tab: search.tab } : {}),
      ...(typeof search.subtab === 'string' ? { subtab: search.subtab } : {}),
      ...(typeof search.batch === 'string' ? { batch: search.batch } : {})
    }),
    component: (): React.JSX.Element => {
      const Screen = SCREENS[page]
      return Screen ? (
        <Suspense fallback={null}>
          <Screen />
        </Suspense>
      ) : (
        <PlaceholderPage page={page} />
      )
    }
  })
)

const seriesDetailRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/series/$seriesId',
  beforeLoad: async ({ context }) => {
    if (!(await isIntegrationsFeatureEnabled(context.queryClient))) {
      throw redirect({ to: '/translate', replace: true })
    }
  },
  component: () => (
    <Suspense fallback={null}>
      <SeriesDetailScreen />
    </Suspense>
  )
})

const movieDetailRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/movies/$movieId',
  beforeLoad: async ({ context }) => {
    if (!(await isIntegrationsFeatureEnabled(context.queryClient))) {
      throw redirect({ to: '/translate', replace: true })
    }
  },
  component: () => (
    <Suspense fallback={null}>
      <MovieDetailScreen />
    </Suspense>
  )
})

const routeTree = rootRoute.addChildren([
  shellRoute.addChildren([
    indexRoute,
    legacyLanguagesRoute,
    ...pageRoutes,
    seriesDetailRoute,
    movieDetailRoute
  ]),
  welcomeRoute
])

/**
 * Hash history in the app: in production the renderer loads from `file://`, where path-based
 * history has nothing to resolve against. Tests pass a memory history.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred router type is what `Register` needs
export function createAppRouter(opts: { queryClient: QueryClient; history?: RouterHistory }) {
  return createRouter({
    routeTree,
    context: { queryClient: opts.queryClient },
    history: opts.history ?? createHashHistory(),
    defaultPreload: false,
    // A new page crossfades `<main>` (styles/main.css, `page`); a search change (`?job=`, `?tab=`)
    // stays instant. Without View Transitions (tests) the router just navigates.
    defaultViewTransition: {
      types: ({ pathChanged }) => (pathChanged ? ['page'] : false)
    }
  })
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter
  }
}
