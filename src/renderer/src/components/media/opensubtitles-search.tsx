import { useId, useState, type FormEvent } from 'react'
import { Download, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type {
  SubtitleSearchRequest,
  SubtitleSearchResult,
  SubtitleSyncRisk
} from '@shared/ipc-contract'
import { parseReleaseName } from '@shared/release-name'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { KeyForm } from '@renderer/components/forms/key-form'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import {
  useOpenSubtitlesStatus,
  useSetOpenSubtitlesKey,
  useSettings
} from '@renderer/data/settings'
import { useProbe } from '@renderer/data/media'
import { useSubtitleDownload, useSubtitleSearch } from '@renderer/data/subtitles'
import { errorMessage } from '@renderer/i18n/error-message'
import { frameRatesDiffer } from '@renderer/lib/frame-rate'
import { languageName } from '@renderer/lib/languages'
import { cn } from '@renderer/lib/utils'
import { FrameRateWarning, SyncNotice } from './opensubtitles-sync'

export interface PickedDownload {
  path: string
  name: string
  language?: string
  syncRisk?: SubtitleSyncRisk
}

/**
 * What the cost review must still say about a pick: nothing for a hash match (made for this very
 * file, so its listed rate does not question it), else the frame rates when they differ.
 */
function syncRiskOf(
  r: SubtitleSearchResult,
  videoFps: number | undefined
): SubtitleSyncRisk | undefined {
  if (r.hashMatch) return undefined
  return frameRatesDiffer(r.fps, videoFps)
    ? { frameRates: { subtitle: r.fps!, video: videoFps! } }
    : {}
}

const toNumber = (s: string): number | undefined => {
  const n = Number(s)
  return s.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 9999 ? n : undefined
}

/** What the caller already knows about the video (the Library), used instead of the file name. */
export interface SearchContext {
  title?: string
  season?: number | null
  episode?: number | null
}

const contextRequest = (c: SearchContext | undefined): Partial<SubtitleSearchRequest> => ({
  ...(c?.title?.trim() ? { query: c.title.trim() } : {}),
  ...(c?.season != null ? { season: c.season } : {}),
  ...(c?.episode != null ? { episode: c.episode } : {})
})

export function OpenSubtitlesSearch({
  videoPath,
  context,
  open,
  onOpenChange,
  onPick
}: {
  videoPath: string
  context?: SearchContext
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (subtitle: PickedDownload) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('opensubtitles.title')}
        description={t('opensubtitles.description')}
        className="w-[min(46rem,calc(100vw-2rem))]"
      >
        <KeyGate
          videoPath={videoPath}
          context={context}
          onPick={(s) => {
            onPick(s)
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function KeyGate({
  videoPath,
  context,
  onPick
}: {
  videoPath: string
  context?: SearchContext
  onPick: (subtitle: PickedDownload) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const status = useOpenSubtitlesStatus()
  const setKey = useSetOpenSubtitlesKey()

  if (status.isPending) return null
  if (status.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(status.error)}
      </p>
    )
  if (status.data.keyPresent)
    return (
      <SearchBody
        key={videoPath}
        videoPath={videoPath}
        context={context}
        loggedIn={!!status.data.username}
        onPick={onPick}
      />
    )
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">{t('opensubtitles.needsKey')}</p>
      <KeyForm
        label={t('settings.keys.opensubtitlesLabel')}
        present={false}
        saving={setKey.isPending}
        error={setKey.error}
        onSave={(key) => setKey.mutateAsync(key)}
        guide={<GuideDialog id="opensubtitles-key" />}
      />
    </div>
  )
}

function SearchBody({
  videoPath,
  context,
  loggedIn,
  onPick
}: {
  videoPath: string
  context?: SearchContext
  loggedIn: boolean
  onPick: (subtitle: PickedDownload) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const preferred = useSettings().data?.['tracks.preferredSourceLangs']
  const known = preferred?.length ? preferred : ['en']
  const [query, setQuery] = useState<string | null>(null)
  const [season, setSeason] = useState<string | null>(null)
  const [episode, setEpisode] = useState<string | null>(null)
  const [languages, setLanguages] = useState<string[] | null>(null)
  const langs = languages ?? known
  const [request, setRequest] = useState<SubtitleSearchRequest | null>(null)
  const current = request ?? { videoPath, languages: known, ...contextRequest(context) }
  const search = useSubtitleSearch(current)
  const download = useSubtitleDownload()
  const videoFps = useProbe(videoPath).data?.fps
  const warningId = useId()

  // Until the search answers (or if it fails), the form shows what the file name says.
  const fromName = parseReleaseName(videoPath)
  const searched = search.data ?? {
    ...fromName,
    query: fromName.title,
    ...(context?.title?.trim() ? { query: context.title.trim() } : {}),
    ...(context?.season != null ? { season: context.season } : {}),
    ...(context?.episode != null ? { episode: context.episode } : {})
  }
  const shown = {
    query: query ?? searched.query,
    season: season ?? String(searched.season ?? ''),
    episode: episode ?? String(searched.episode ?? '')
  }

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    const s = toNumber(shown.season)
    const ep = toNumber(shown.episode)
    const next: SubtitleSearchRequest = {
      videoPath,
      ...(shown.query.trim() ? { query: shown.query.trim() } : {}),
      languages: langs,
      ...(s !== undefined ? { season: s } : {}),
      ...(ep !== undefined ? { episode: ep } : {})
    }
    // An identical request keeps its query key, so a failed one is only retried when asked.
    if (search.isError && JSON.stringify(next) === JSON.stringify(current)) void search.refetch()
    else setRequest(next)
  }

  const toggle = (tag: string): void =>
    setLanguages(langs.includes(tag) ? langs.filter((l) => l !== tag) : [...langs, tag])

  const pick = (r: SubtitleSearchResult): void =>
    download.mutate(r.fileId, {
      onSuccess: (d) => {
        if (d.remaining !== undefined)
          toast.info(t('opensubtitles.remaining', { count: d.remaining }))
        const syncRisk = syncRiskOf(r, videoFps)
        onPick({
          path: d.path,
          name: r.release,
          ...(r.language ? { language: r.language } : {}),
          ...(syncRisk ? { syncRisk } : {})
        })
      },
      onError: (err) => toast.error(errorMessage(err))
    })

  const results = search.isError ? [] : (search.data?.results ?? [])

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <form onSubmit={submit} className="grid gap-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_5rem]">
          <label className="col-span-2 grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-1">
            {t('opensubtitles.query')}
            <Input
              value={shown.query}
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            {t('opensubtitles.season')}
            <Input
              inputMode="numeric"
              value={shown.season}
              onChange={(e) => setSeason(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            {t('opensubtitles.episode')}
            <Input
              inputMode="numeric"
              value={shown.episode}
              onChange={(e) => setEpisode(e.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('opensubtitles.languages')}
            className="flex flex-wrap gap-1.5"
          >
            {known.map((tag) => {
              const on = langs.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(tag)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-xs',
                    on ? 'border-primary bg-primary-soft/40' : 'text-muted-foreground'
                  )}
                >
                  {languageName(tag, i18n.language)}
                </button>
              )
            })}
          </div>
          {langs.length === 0 ? (
            <span className="text-xs text-muted-foreground">{t('opensubtitles.anyLanguage')}</span>
          ) : null}
          <Button type="submit" className="ml-auto" disabled={search.isFetching}>
            <Search />
            {search.isFetching ? t('opensubtitles.searching') : t('opensubtitles.search')}
          </Button>
        </div>
      </form>

      {search.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(search.error)}
        </p>
      ) : search.isPending ? (
        <p className="text-sm text-muted-foreground">{t('opensubtitles.searching')}</p>
      ) : results.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('opensubtitles.noResults')}</p>
      ) : (
        <>
          <SyncNotice hasHashMatch={results.some((r) => r.hashMatch)} />
          <ul className="grid max-h-[45dvh] grid-cols-[minmax(0,1fr)] divide-y overflow-y-auto pr-1">
            {results.map((r) => {
              const fpsWarning = syncRiskOf(r, videoFps)?.frameRates
                ? `${warningId}-${r.fileId}`
                : undefined
              return (
                <li
                  key={r.fileId}
                  className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3 sm:py-2"
                >
                  <div className="grid min-w-0 flex-1 gap-1">
                    <span
                      className="line-clamp-2 break-all text-sm font-medium sm:line-clamp-none sm:truncate"
                      title={r.release}
                    >
                      {r.release}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span>{r.language ? languageName(r.language, i18n.language) : '—'}</span>
                      <span>{t('opensubtitles.downloads', { count: r.downloads })}</span>
                      {r.hashMatch ? (
                        <Badge tone="success">{t('opensubtitles.badge.hashMatch')}</Badge>
                      ) : null}
                      {r.trusted ? (
                        <Badge tone="primary">{t('opensubtitles.badge.trusted')}</Badge>
                      ) : null}
                      {r.hearingImpaired ? (
                        <Badge>{t('opensubtitles.badge.hearingImpaired')}</Badge>
                      ) : null}
                      {r.machineTranslated ? (
                        <Badge tone="warning">{t('opensubtitles.badge.machine')}</Badge>
                      ) : null}
                    </span>
                    {fpsWarning ? (
                      <FrameRateWarning id={fpsWarning} subtitle={r.fps!} video={videoFps!} />
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    className="self-start sm:self-center sm:shrink-0"
                    disabled={download.isPending}
                    onClick={() => pick(r)}
                    aria-label={t('opensubtitles.useNamed', { name: r.release })}
                    aria-describedby={fpsWarning}
                  >
                    <Download />
                    {download.isPending && download.variables === r.fileId
                      ? t('opensubtitles.downloading')
                      : t('opensubtitles.use')}
                  </Button>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {loggedIn ? null : (
        <p className="text-xs text-muted-foreground">{t('opensubtitles.quotaNote')}</p>
      )}
    </div>
  )
}
