import { useTranslation } from 'react-i18next'
import type { Job } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { Badge } from '@renderer/components/ui/badge'
import { isTerminal } from '@renderer/data/jobs'
import { episodeCode } from '@renderer/lib/episode'

const when = (iso: string, lang: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(d)
}

/**
 * One line for a job that is running or over: what it is on the left (the title, else the file),
 * and on the right what sets it apart. The status is not repeated here: the result and the
 * progress say it, and the setup lives under "Details".
 */
export function JobHeader({ job }: { job: Job }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const m = job.media
  const ended = job.finishedAt && isTerminal(job.status) ? when(job.finishedAt, i18n.language) : ''
  return (
    <header className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
      <h2 className="min-w-[min(100%,12rem)] flex-1 overflow-hidden text-base font-semibold">
        {m ? (
          <span className="block truncate" title={job.source}>
            {m.episode
              ? `${m.title} · ${episodeCode(m.episode.season, m.episode.episode)}`
              : `${m.title}${m.year ? ` (${m.year})` : ''}`}
          </span>
        ) : (
          <MiddleTruncate text={job.source} className="data text-sm" />
        )}
      </h2>
      <p className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge tone="muted">{t(`jobs.kind.${job.kind}`)}</Badge>
        {job.batchId ? <Badge>{t('jobs.batch')}</Badge> : null}
        {job.memory === 'skip' ? <Badge tone="primary">{t('jobs.memory.skipped')}</Badge> : null}
        {job.attempt > 1 ? <span>{t('jobs.attempt', { n: job.attempt })}</span> : null}
        {ended ? <span>{ended}</span> : null}
      </p>
    </header>
  )
}
