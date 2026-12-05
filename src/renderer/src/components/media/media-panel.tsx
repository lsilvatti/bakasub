import { useEffect, useState } from 'react'
import { Film } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { KeyForm } from '@renderer/components/forms/key-form'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { HelpTip } from '@renderer/components/ui/help-tip'
import { useQuery } from '@tanstack/react-query'
import { useIdentify, useMediaLookup } from '@renderer/data/media'
import { qk } from '@renderer/data/query-keys'
import { useSetTmdbKey } from '@renderer/data/settings'
import { unwrap } from '@renderer/lib/ipc'
import { episodeCode } from '@renderer/lib/episode'
import { cn } from '@renderer/lib/utils'
import { ClampedText } from './clamped-text'
import { EpisodeFields } from './episode-fields'
import type { MediaChoice } from './media-choice'
import { TitleSearch } from './title-search'

/**
 * TMDB context for a file: recognized from the name when possible, searchable, with an editable
 * episode for series and an "Include" switch. Controlled by the wizard (`MediaChoice`).
 */
export function MediaPanel({
  fileName,
  value,
  onChange
}: {
  fileName: string
  value: MediaChoice
  onChange: (patch: Partial<MediaChoice>) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const fromLibrary = Boolean(value.fromLibrary)
  const identify = useIdentify(fromLibrary ? null : fileName)
  const tmdbKey = useQuery({
    queryKey: qk.settings.tmdbKey(),
    queryFn: () => unwrap(window.api.settings.tmdbKeyStatus()),
    enabled: fromLibrary
  })
  const id = identify.data
  const release = id?.release
  const series = value.ref?.kind === 'series'
  const ep =
    series && value.season !== null && value.episode !== null
      ? { season: value.season, episode: value.episode }
      : null
  const lookup = useMediaLookup(value.ref, ep)
  const details = lookup.data?.details

  // Seed once per file from the identification; a later user change is never overwritten.
  // Not while there is no key: the answer is empty, and the one after the key is saved must seed.
  useEffect(() => {
    if (fromLibrary || !id || id.status === 'no-key' || value.seeded) return
    onChange({
      seeded: true,
      ref: id.match ? { provider: 'tmdb', id: id.match.id, kind: id.match.kind } : null,
      auto: !!id.match,
      season: id.release.season ?? null,
      episode: id.release.episode ?? null
    })
  }, [fromLibrary, id, value.seeded, onChange])

  if (id?.status === 'no-key' || (fromLibrary && tmdbKey.data?.present === false)) {
    return <TmdbNoKey />
  }

  const fileEpisode =
    release?.season !== undefined && release.episode !== undefined
      ? episodeCode(release.season, release.episode)
      : undefined

  const statusNotice =
    !fromLibrary && identify.isPending ? (
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">
          {t('media.identifying', { query: fileName })}
        </p>
        {/* The shape of what comes back: year and kind, then the synopsis. */}
        <div aria-hidden className="grid animate-pulse gap-2">
          <span className="h-3 w-40 rounded-md bg-muted" />
          <span className="h-3 w-full rounded-md bg-muted" />
          <span className="h-3 w-4/5 rounded-md bg-muted" />
        </div>
      </div>
    ) : (identify.isError || id?.status === 'offline') && !value.ref ? (
      <p className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
        {t('media.offline')}
      </p>
    ) : id?.status === 'not-found' && !value.ref ? (
      <p className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
        {t('media.notFound', { query: release?.title ?? fileName })}
      </p>
    ) : null

  return (
    <section
      className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-md border bg-card/92 p-3.5 sm:p-5"
      aria-labelledby="media-heading"
    >
      <h3 id="media-heading" className="sr-only">
        {t('media.heading')}
      </h3>
      <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:grid-rows-[auto_1fr] sm:gap-x-5">
        <div className="w-16 sm:row-span-2 sm:w-28">
          {details?.posterUrl ? (
            <img
              src={details.posterUrl}
              alt=""
              className="aspect-[2/3] w-full rounded-md object-cover shadow-lg ring-1 ring-black/20 animate-fade-in"
            />
          ) : identify.isPending ? (
            // Skeleton in the poster's shape while the title is being identified.
            <div aria-hidden className="aspect-[2/3] w-full animate-pulse rounded-md bg-muted" />
          ) : (
            <div className="grid aspect-[2/3] w-full place-items-center rounded-md border border-dashed text-muted-foreground">
              <Film className="size-6" />
            </div>
          )}
        </div>

        <div className="min-w-0 self-center sm:self-start">
          <TitleSearch
            key={details?.id ?? 'none'}
            value={details?.title ?? release?.title ?? value.libraryTitle ?? ''}
            selectedId={value.ref?.id ?? null}
            onPick={(r) =>
              onChange({ ref: { provider: 'tmdb', id: r.id, kind: r.kind }, auto: false })
            }
          />
        </div>

        {statusNotice || details ? (
          <div className="col-span-2 grid min-w-0 content-start gap-3 sm:col-span-1 sm:col-start-2">
            {statusNotice}

            {details ? (
              <div className={cn('grid gap-3 transition-opacity', !value.include && 'opacity-45')}>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  {details.year ? <span>{details.year}</span> : null}
                  <span>{details.kind === 'series' ? t('media.series') : t('media.movie')}</span>
                  {details.runtime ? (
                    <span>{t('media.runtime', { minutes: details.runtime })}</span>
                  ) : null}
                  {value.auto ? <span className="text-xs">{t('media.recognized')}</span> : null}
                </p>
                {details.genres.length ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {details.genres.map((g) => (
                      <li
                        key={g}
                        className="rounded-md bg-secondary px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        {g}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {details.synopsis ? <ClampedText>{details.synopsis}</ClampedText> : null}
                {details.kind === 'movie' && fileEpisode ? (
                  <p className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
                    {t('media.movieWithEpisode', { code: fileEpisode })}
                  </p>
                ) : null}
                {details.kind === 'series' ? (
                  <EpisodeFields
                    season={value.season}
                    episode={value.episode}
                    release={release}
                    fromLibrary={fromLibrary}
                    details={ep ? lookup.data?.episode : undefined}
                    loading={lookup.isFetching}
                    onChange={(n) => onChange(n)}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
        {details ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={value.include}
              onCheckedChange={(v) => onChange({ include: v === true })}
            />
            {t('media.include')}
          </label>
        ) : null}
        {details ? <HelpTip>{t('help.include')}</HelpTip> : null}
        <span className="text-[11px] text-muted-foreground sm:ml-auto">
          {details && !i18n.language.startsWith('en')
            ? `${t('media.inEnglish')} · ${t('media.attribution')}`
            : t('media.attribution')}
        </span>
      </div>
    </section>
  )
}

/**
 * Without a TMDB key: one line, the guide, and the key form on demand. Saving the key asks
 * `media:identify` again (see `useSetTmdbKey`), so the wizard that shows it picks the titles up.
 */
export function TmdbNoKey(): React.JSX.Element {
  const { t } = useTranslation()
  const save = useSetTmdbKey()
  const [open, setOpen] = useState(false)
  return (
    <section className="grid gap-3 rounded-md border border-dashed bg-card/92 p-4">
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Film className="mt-0.5 size-4 shrink-0" />
        {t('media.noKey')}
      </p>
      {open ? (
        <KeyForm
          label={t('welcome.tmdb.label')}
          present={false}
          saving={save.isPending}
          error={save.error}
          onSave={(key) => save.mutateAsync(key)}
          guide={<GuideDialog id="tmdb-key" />}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setOpen(true)}>
            {t('media.addKey')}
          </Button>
          <GuideDialog id="tmdb-key" />
        </div>
      )}
    </section>
  )
}
