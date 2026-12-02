import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Job } from '@shared/ipc-contract'
import { WaitLabel } from '@renderer/components/common/wait-label'
import { Progress } from '@renderer/components/ui/tabs'
import { formatUsd } from '@renderer/lib/format'
import { etaText, remainingMs } from './eta'
import { TranslationTimeline } from './translation-timeline'

/**
 * How much is left: step, lines done and time remaining, cost so far, the bar and any wait.
 * During translation the bar is the episode split into lanes, each filling on its own
 * (`TranslationTimeline`); otherwise it is a plain bar. `now` is injectable so the estimate can be tested.
 */
export function JobProgress({ job, now }: { job: Job; now?: number }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  // The estimate moves with the clock between progress events.
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    if (now !== undefined) return
    const id = setInterval(() => setTick(Date.now()), 5_000)
    return () => clearInterval(id)
  }, [now])
  const p = job.progress
  const tr = p.translation
  const queued = job.status === 'queued'
  const fraction = tr && tr.total > 0 ? tr.done / tr.total : p.stepFraction
  const left = tr && !queued ? remainingMs(tr, job.startedAt, now ?? tick) : null
  const eta = left === null ? null : etaText(left)
  return (
    <div className="grid gap-2" aria-live="polite">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">
          {queued
            ? t('jobs.status.queued')
            : p.step
              ? t(`jobs.step.${p.step}`)
              : t('jobs.status.running')}
        </span>
        {tr ? (
          <span className="data text-muted-foreground">
            {t('jobs.lines', { done: tr.done, count: tr.total })}
            {eta ? ` · ${t(eta.key, eta)}` : ''}
          </span>
        ) : null}
        {p.cost ? (
          <span className="data ml-auto text-xs text-muted-foreground">
            {t('jobs.cost', { value: formatUsd(p.cost, i18n.language) })}
          </span>
        ) : null}
      </div>
      {tr?.timeline && !queued ? (
        <TranslationTimeline
          timeline={tr.timeline}
          done={tr.done}
          label={t('jobs.progressLabel')}
          valueText={t('jobs.lines', { done: tr.done, count: tr.total })}
        />
      ) : (
        <Progress value={queued ? 0 : fraction} aria-label={t('jobs.status.running')} />
      )}
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        {tr && tr.cached > 0 ? <span>{t('jobs.cached', { count: tr.cached })}</span> : null}
        {p.waiting ? <WaitLabel waiting={p.waiting} /> : null}
      </div>
    </div>
  )
}
