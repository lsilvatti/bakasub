import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, ArrowLeft, Film, Folder, RefreshCw, Tv } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LibrarySubtitle } from '@shared/ipc-contract'
import { ClampedText } from '@renderer/components/media/clamped-text'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import type { ActiveLibraryJob } from '@renderer/lib/library-jobs'
import { cn } from '@renderer/lib/utils'
import { matchesLibraryTargetLanguage } from './library-list'

export function LibraryDetailTopBar({
  backTo,
  backLabel,
  showRefresh,
  isRefreshing,
  refreshDisabled,
  onRefresh
}: {
  backTo: '/series' | '/movies'
  backLabel: string
  showRefresh: boolean
  isRefreshing: boolean
  refreshDisabled: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <Button variant="ghost" size="sm" asChild>
        <Link to={backTo}>
          <ArrowLeft aria-hidden />
          {backLabel}
        </Link>
      </Button>

      {showRefresh ? (
        <Button variant="outline" size="sm" disabled={refreshDisabled} onClick={onRefresh}>
          <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} aria-hidden />
          {isRefreshing ? t('library.controls.refreshing') : t('library.controls.refresh')}
        </Button>
      ) : null}
    </div>
  )
}

export function LibraryDetailSkeleton({
  ariaLabel,
  rowCount = 3
}: {
  ariaLabel: string
  rowCount?: number
}): React.JSX.Element {
  return (
    <div className="grid gap-3.5" aria-busy="true" aria-label={ariaLabel}>
      <div className="flex items-center justify-between gap-2">
        <div className="h-7 w-32 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        <div className="h-7 w-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
      </div>
      <section className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3.5 gap-y-3 rounded-md border bg-card/92 p-3.5 backdrop-blur-md sm:grid-rows-[auto_1fr] sm:gap-x-5 sm:gap-y-2.5 sm:p-5">
        <div className="aspect-[2/3] w-[76px] shrink-0 animate-pulse rounded-md bg-muted motion-reduce:animate-none sm:row-span-2 sm:w-24 md:w-28" />
        <div className="grid min-w-0 gap-2">
          <div className="h-6 w-60 max-w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-44 max-w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        </div>
        <div className="col-span-2 grid min-w-0 gap-2.5 sm:col-span-1 sm:col-start-2">
          <div className="h-4 w-72 max-w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          <div className="h-3.5 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          <div className="h-3.5 w-4/5 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        </div>
      </section>
      <section className="grid gap-3 rounded-md border bg-card/92 p-4 backdrop-blur-md">
        <div className="h-5 w-44 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        {Array.from({ length: rowCount }, (_, i) => (
          <div
            key={i}
            className="h-11 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
          />
        ))}
      </section>
    </div>
  )
}

export function LibraryDetailStatePanel({
  title,
  body,
  error = false,
  actions
}: {
  title: string
  body: string
  error?: boolean
  actions?: ReactNode
}): React.JSX.Element {
  return (
    <section
      role={error ? 'alert' : undefined}
      className="grid justify-items-start gap-3 rounded-md border bg-card/92 px-5 py-6 backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        {error ? <AlertTriangle className="size-4 text-destructive" aria-hidden /> : null}
        <h1
          className={cn('text-base font-semibold', error ? 'text-destructive' : 'text-foreground')}
        >
          {title}
        </h1>
      </div>
      <p className="max-w-prose text-[13px] leading-relaxed text-muted-foreground">{body}</p>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </section>
  )
}

function LibraryMediaPoster({
  posterUrl,
  title,
  fallbackIcon
}: {
  posterUrl: string | null
  title: string
  fallbackIcon: 'tv' | 'film'
}): React.JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showImage = Boolean(posterUrl) && failedUrl !== posterUrl

  return (
    <div className="w-[76px] shrink-0 sm:w-24 md:w-28">
      {showImage ? (
        <img
          src={posterUrl!}
          alt={title}
          onError={() => setFailedUrl(posterUrl)}
          className="aspect-[2/3] w-full rounded-md border border-white/10 object-cover shadow-lg shadow-black/45"
        />
      ) : (
        <div
          aria-hidden
          className="grid aspect-[2/3] w-full place-items-center rounded-md border bg-muted text-muted-foreground"
        >
          {fallbackIcon === 'film' ? <Film className="size-7" /> : <Tv className="size-7" />}
        </div>
      )}
    </div>
  )
}

export function LibraryDetailHeader({
  posterUrl,
  title,
  year,
  sourceLabel,
  fallbackIcon,
  meta,
  coverage,
  warnings,
  overview,
  path
}: {
  posterUrl: string | null
  title: string
  year: number
  sourceLabel: 'Sonarr' | 'Radarr'
  fallbackIcon: 'tv' | 'film'
  meta?: ReactNode
  coverage: ReactNode
  warnings?: ReactNode
  overview: string | null
  path: string | null
}): React.JSX.Element {
  return (
    <section className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3.5 gap-y-3 rounded-md border bg-card/92 p-3.5 backdrop-blur-md sm:grid-rows-[auto_1fr] sm:gap-x-5 sm:gap-y-2.5 sm:p-5">
      <div className="sm:row-span-2">
        <LibraryMediaPoster posterUrl={posterUrl} title={title} fallbackIcon={fallbackIcon} />
      </div>

      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h1 className="text-lg leading-tight font-semibold text-foreground sm:text-xl">
            {title}
          </h1>
          {year > 0 ? <span className="data text-sm text-muted-foreground">{year}</span> : null}
          <Badge tone="muted">{sourceLabel}</Badge>
        </div>

        {meta ? (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
            {meta}
          </div>
        ) : null}
      </div>

      <div className="col-span-2 grid min-w-0 gap-2.5 sm:col-span-1 sm:col-start-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">{coverage}</div>

        {warnings}

        {overview ? (
          <ClampedText className="text-[13px] leading-relaxed text-foreground">
            {overview}
          </ClampedText>
        ) : null}

        {path ? (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Folder className="size-3.5 shrink-0" aria-hidden />
            <span className="data truncate" title={path}>
              {path}
            </span>
          </div>
        ) : null}
      </div>
    </section>
  )
}

export function LibrarySubtitleTagButton({
  sub,
  tagKey,
  targetLang,
  disabled,
  isProbing,
  onClick
}: {
  sub: LibrarySubtitle
  tagKey: string
  targetLang: string | null
  disabled: boolean
  isProbing: boolean
  onClick: (sub: LibrarySubtitle, tagKey: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const isTarget = !sub.forced && matchesLibraryTargetLanguage(sub.language, targetLang)

  const toneClass = isProbing
    ? 'border-violet bg-secondary text-foreground cursor-wait'
    : sub.forced
      ? 'border-warning/35 bg-warning/15 text-warning hover:border-warning'
      : isTarget
        ? 'border-primary/40 bg-primary-soft text-primary hover:border-primary hover:bg-primary-soft/90'
        : sub.source === 'embedded'
          ? 'border-violet/25 bg-secondary text-secondary-foreground hover:border-violet'
          : 'border-border bg-muted text-foreground hover:border-muted-foreground'

  const langLabel = sub.language ?? t('library.seriesDetail.unknownLang')
  const originText =
    sub.source === 'embedded'
      ? t('library.seriesDetail.embedded')
      : sub.format
        ? `${t('library.seriesDetail.loose')} .${sub.format}`
        : t('library.seriesDetail.loose')

  const titleText =
    sub.source === 'embedded'
      ? t('library.seriesDetail.tagTitleEmbedded')
      : t('library.seriesDetail.tagTitleLoose')

  return (
    <button
      type="button"
      disabled={disabled || isProbing}
      aria-busy={isProbing || undefined}
      title={titleText}
      onClick={() => onClick(sub, tagKey)}
      className={cn(
        'inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-55 sm:min-h-0 sm:px-2 sm:py-0.5 [@media(pointer:coarse)]:min-h-9',
        isProbing ? 'disabled:opacity-100' : 'disabled:cursor-not-allowed',
        toneClass
      )}
    >
      {isProbing ? (
        <>
          <span
            aria-hidden
            className="size-3 shrink-0 animate-spin rounded-full border-2 border-violet/30 border-t-primary motion-reduce:animate-none"
          />
          <span>{t('library.seriesDetail.probingTag')}</span>
        </>
      ) : (
        <>
          <span className="data">{langLabel}</span>
          <span>
            · {originText}
            {sub.sdh ? ` · ${t('library.seriesDetail.sdh')}` : ''}
            {sub.forced ? ` · ${t('library.seriesDetail.forced')}` : ''}
          </span>
        </>
      )}
    </button>
  )
}

export function LibraryJobCell({ job }: { job: ActiveLibraryJob }): React.JSX.Element {
  const { t } = useTranslation()

  const badge =
    job.status === 'running' ? (
      <Badge tone="primary" className="data gap-1.5">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />
        {job.progressPct !== null
          ? t('library.job.runningPct', { pct: job.progressPct })
          : t('library.job.running')}
      </Badge>
    ) : job.status === 'awaiting-confirmation' ? (
      <Badge tone="warning">{t('library.job.confirm')}</Badge>
    ) : (
      <Badge tone="muted">{t('library.job.queued')}</Badge>
    )

  return (
    <>
      {badge}
      <Button variant="ghost" size="sm" asChild>
        <Link to="/queue" search={{ job: job.id }}>
          {t('library.job.viewInQueue')}
        </Link>
      </Button>
    </>
  )
}

export function LibraryFileMissingBanner({
  path,
  description,
  settingsSubtab,
  className
}: {
  path: string | null
  description: string
  settingsSubtab: 'sonarr' | 'radarr'
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      className={cn(
        'mt-0.5 flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs',
        className
      )}
    >
      <div className="grid min-w-0 gap-0.5">
        <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>{t('library.seriesDetail.fileNotFoundTitle')}</span>
        </span>
        {path ? (
          <span className="data text-[11px] break-all text-muted-foreground">{path}</span>
        ) : null}
        <span className="text-muted-foreground">{description}</span>
      </div>
      <Button variant="outline" size="sm" asChild>
        <Link to="/settings" search={{ tab: 'integrations', subtab: settingsSubtab }}>
          {t('library.controls.openSettings')}
        </Link>
      </Button>
    </div>
  )
}

export function LibrarySubtitleLegend({
  targetLang
}: {
  targetLang: string | null
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1 py-1 text-xs text-muted-foreground">
      <span>{t('library.seriesDetail.legendLabel')}</span>
      <Badge tone="primary">
        {targetLang
          ? t('library.seriesDetail.legendTarget', { lang: targetLang })
          : t('library.seriesDetail.legendTargetGeneric')}
      </Badge>
      <Badge tone="violet">{t('library.seriesDetail.legendEmbedded')}</Badge>
      <Badge tone="muted">{t('library.seriesDetail.legendLoose')}</Badge>
      <Badge tone="warning">{t('library.seriesDetail.legendForced')}</Badge>
    </div>
  )
}
