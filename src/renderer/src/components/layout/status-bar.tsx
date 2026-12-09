import { useSyncExternalStore } from 'react'
import { Link } from '@tanstack/react-router'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Job } from '@shared/ipc-contract'
import { jobCounts, useJobs } from '@renderer/data/jobs'
import {
  appDisplayVersion,
  updatePending,
  useAppInfo,
  useAppUpdateStatus
} from '@renderer/data/app'
import { useApiKeyStatus, useTmdbKeyStatus } from '@renderer/data/settings'
import { useSidecarReport } from '@renderer/data/sidecars'
import { cooldownUntil, sessionCost } from '@renderer/data/jobs'
import { formatUsd } from '@renderer/lib/format'
import { useCountdown } from '@renderer/lib/use-countdown'
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Tooltip
} from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/utils'
import { streamStatus } from '@renderer/web/stream-status'

/** One floating group of the status bar: same surface as the floating sidebar. */
const PILL =
  'enter-fade flex min-h-7 h-auto min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-card/90 px-3 py-1 shadow-lg shadow-black/30 backdrop-blur-md sm:gap-x-4'

function Cooldown({ until }: { until: number }): React.JSX.Element | null {
  const { t } = useTranslation()
  const seconds = useCountdown(until)
  if (!seconds) return null
  return <span className="enter-fade text-warning">{t('status.cooldown', { seconds })}</span>
}

/** 0..1 for a running job: translation lines when known, else the step fraction. */
function jobFraction(j: Job): number {
  const tr = j.progress.translation
  if (tr && tr.total > 0) return tr.done / tr.total
  return j.progress.stepFraction ?? 0
}

interface StatusSummary {
  counts: ReturnType<typeof jobCounts>
  /** Mean 0..1 of the running jobs. */
  avg: number
  cost: number
  /** End of the latest lane cooldown; `Cooldown` hides itself once it runs out. */
  cooldown?: number
}

const EMPTY_SUMMARY: StatusSummary = {
  counts: jobCounts(undefined),
  avg: 0,
  cost: 0
}

/** What the bar shows of the jobs list: structurally shared, so equal values skip a render. */
function statusSummary(jobs: readonly Job[]): StatusSummary {
  const running = jobs.filter((j) => j.status === 'running')
  return {
    counts: jobCounts(jobs),
    avg: running.length ? running.reduce((s, j) => s + jobFraction(j), 0) / running.length : 0,
    cost: sessionCost(jobs),
    cooldown: cooldownUntil(jobs)
  }
}

/**
 * Quiet by default: it shows only what the person can act on or what the session spends. Busy
 * work, awaiting confirmations, the session cost and a rate-limit countdown are the sole
 * permanent items. Video tools and keys appear only when they are missing (text, no colour
 * for the OK state); the app version carries the tool versions in its tooltip.
 */
export function StatusBar(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { counts, avg, cost, cooldown } = useJobs(statusSummary).data ?? EMPTY_SUMMARY
  const tools = useSidecarReport().data
  const apiKey = useApiKeyStatus().data
  const tmdb = useTmdbKeyStatus().data
  const info = useAppInfo()
  const update = useAppUpdateStatus()
  // Web UI only: while the event stream is down, the queue and status above may be stale.
  const reconnecting =
    useSyncExternalStore(streamStatus.subscribe, streamStatus.current) === 'reconnecting'

  const toolsMissing = tools !== undefined && !tools.ready
  const keyMissing = apiKey?.present === false
  const tmdbMissing = tmdb?.present === false

  // Only what the report knows: a tool with no version (never installed) reads as "—".
  const toolVersions = tools?.tools.map((x) => (
    <span key={x.name} className="block">
      {x.name} <span className="data">{x.installedVersion ?? '—'}</span>
    </span>
  ))

  const versionLabel = info.data ? (
    <>
      {t('status.version', { version: appDisplayVersion(info.data) })}
      {updatePending(update.data) ? (
        <span className="ml-1 text-primary">{t('status.update')}</span>
      ) : null}
    </>
  ) : null

  const activity = counts.running > 0 || counts.awaiting > 0 || cooldown || cost > 0
  const alerts = toolsMissing || keyMissing || tmdbMissing || versionLabel

  return (
    // Floating pills over the artwork, aligned with the sidebar: no strip of its own.
    <footer className="relative flex shrink-0 flex-wrap items-center gap-2 px-2 pb-2 text-xs text-muted-foreground [view-transition-name:status-bar]">
      {reconnecting ? (
        <div role="status" className={cn(PILL, 'text-warning')}>
          <span className="flex items-center gap-2">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-warning" />
            {t('status.reconnecting')}
          </span>
        </div>
      ) : null}
      {activity ? (
        <div className={PILL}>
          {counts.running > 0 || counts.awaiting > 0 ? (
            <Link to="/queue" className="enter-fade flex items-center gap-2 hover:text-foreground">
              {counts.running > 0 ? (
                <>
                  <span aria-hidden className="size-2 animate-pulse rounded-full bg-primary" />
                  <span>{t('status.running', { count: counts.running })}</span>
                  <span className="sm:hidden">
                    · <span className="data">{Math.round(avg * 100)}%</span>
                  </span>
                </>
              ) : null}
              {counts.awaiting > 0 ? (
                <span className="enter-fade text-warning">
                  {counts.running > 0 ? '· ' : ''}
                  {t('status.awaiting', { count: counts.awaiting })}
                </span>
              ) : null}
            </Link>
          ) : null}
          {counts.running > 0 && (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(avg * 100)}
              className="hidden h-1.5 w-28 overflow-hidden rounded-md bg-muted sm:block"
            >
              <div
                className="bg-brand h-full transition-[width] duration-300 ease-out"
                style={{ width: `${avg * 100}%` }}
              />
            </div>
          )}
          {cooldown ? <Cooldown until={cooldown} /> : null}
          {cost > 0 ? (
            <span className="data">
              {t('status.sessionCost', { value: formatUsd(cost, i18n.language) })}
            </span>
          ) : null}
        </div>
      ) : null}
      {alerts ? (
        <div className={cn(PILL, 'ml-auto')}>
          {toolsMissing ? (
            <Link
              to="/settings"
              search={{ tab: 'advanced' }}
              className="enter-fade text-warning underline-offset-2 hover:underline"
            >
              {t('status.tools.missing')}
            </Link>
          ) : null}
          {keyMissing ? (
            <Link
              to="/settings"
              search={{ tab: 'keys' }}
              className="enter-fade text-warning underline-offset-2 hover:underline"
            >
              {t('status.apiKey.missing')}
            </Link>
          ) : null}
          {tmdbMissing ? (
            <Link
              to="/settings"
              search={{ tab: 'keys' }}
              className="enter-fade underline-offset-2 hover:text-foreground hover:underline"
            >
              {t('status.tmdb.missing')}
            </Link>
          ) : null}
          {versionLabel ? (
            <span className="inline-flex items-center gap-1.5">
              <Tooltip
                content={
                  toolVersions?.length ? <span className="grid gap-0.5">{toolVersions}</span> : null
                }
                side="top"
              >
                <Link to="/settings" search={{ tab: 'about' }} className="hover:text-foreground">
                  {versionLabel}
                </Link>
              </Tooltip>
              {toolVersions?.length ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label={t('status.tools.versions')}
                      title={t('status.tools.versions')}
                      className="-my-1 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [@media(min-width:768px)_and_(hover:hover)]:hidden"
                    >
                      <Info className="size-3.5" aria-hidden />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent side="top" align="end" className="grid w-60 gap-2 p-3 text-xs">
                    <div className="grid gap-1">
                      <p className="font-medium text-foreground">{t('status.tools.versions')}</p>
                      <div className="grid gap-0.5 text-muted-foreground">{toolVersions}</div>
                    </div>
                    <PopoverClose asChild>
                      <Link
                        to="/settings"
                        search={{ tab: 'about' }}
                        className="text-primary underline-offset-2 hover:underline"
                      >
                        {t('nav.settings')} → {t('settings.tabs.about')}
                      </Link>
                    </PopoverClose>
                  </PopoverContent>
                </Popover>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
    </footer>
  )
}
