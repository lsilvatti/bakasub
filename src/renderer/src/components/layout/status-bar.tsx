import { Link } from '@tanstack/react-router'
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
import { Tooltip } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/utils'
import { displayStatus } from '@renderer/lib/job-status'

/** One floating group of the status bar: same surface as the floating sidebar. */
const PILL =
  'enter-fade flex h-7 items-center gap-4 rounded-md border bg-card/90 px-3 shadow-lg shadow-black/30 backdrop-blur-md'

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

/**
 * Quiet by default: it shows only what the person can act on or what the session spends. Busy
 * work, awaiting confirmations, the session cost and a rate-limit countdown are the sole
 * permanent items. Video tools and keys appear only when they are missing (text, no colour
 * for the OK state); the app version carries the tool versions in its tooltip.
 */
export function StatusBar(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const jobs = useJobs().data
  const counts = jobCounts(jobs)
  const running = jobs?.filter((j) => displayStatus(j) === 'running') ?? []
  const avg = running.length ? running.reduce((s, j) => s + jobFraction(j), 0) / running.length : 0
  const tools = useSidecarReport().data
  const apiKey = useApiKeyStatus().data
  const tmdb = useTmdbKeyStatus().data
  const info = useAppInfo()
  const update = useAppUpdateStatus()
  const cost = sessionCost(jobs)
  const cooldown = cooldownUntil(jobs)

  const toolsMissing = tools !== undefined && !tools.ready
  const keyMissing = apiKey?.present === false
  const tmdbMissing = tmdb?.present === false

  // Only what the report knows: a tool with no version (never installed) reads as "—".
  const toolVersions = tools?.tools.map((x) => (
    <span key={x.name} className="block">
      {x.name} <span className="data">{x.installedVersion ?? '—'}</span>
    </span>
  ))

  const version = info.data ? (
    <Link to="/settings" search={{ tab: 'about' }} className="hover:text-foreground">
      {t('status.version', { version: appDisplayVersion(info.data) })}
      {updatePending(update.data) ? (
        <span className="ml-1 text-primary">{t('status.update')}</span>
      ) : null}
    </Link>
  ) : null

  const activity = counts.running > 0 || counts.awaiting > 0 || cooldown || cost > 0
  const alerts = toolsMissing || keyMissing || tmdbMissing || version

  return (
    // Floating pills over the artwork, aligned with the sidebar: no strip of its own.
    <footer className="relative flex shrink-0 items-center gap-2 px-2 pb-2 text-xs text-muted-foreground [view-transition-name:status-bar]">
      {activity ? (
        <div className={PILL}>
          {counts.running > 0 || counts.awaiting > 0 ? (
            <Link to="/queue" className="enter-fade flex items-center gap-2 hover:text-foreground">
              {counts.running > 0 ? (
                <>
                  <span aria-hidden className="size-2 animate-pulse rounded-full bg-primary" />
                  <span>{t('status.running', { count: counts.running })}</span>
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
          {running.length > 0 && (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(avg * 100)}
              className="h-1.5 w-28 overflow-hidden rounded-md bg-muted"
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
          {version && toolVersions?.length ? (
            <Tooltip content={<span className="grid gap-0.5">{toolVersions}</span>} side="top">
              {version}
            </Tooltip>
          ) : (
            version
          )}
        </div>
      ) : null}
    </footer>
  )
}
