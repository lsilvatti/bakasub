import { useEffect } from 'react'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@renderer/components/ui/badge'
import { useProbe } from '@renderer/data/media'
import { useSettings } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { languageName } from '@renderer/lib/languages'
import type { LooseSubtitleInfo } from '@shared/ipc-contract'
import { pickSource, translatableLoose } from '@renderer/lib/tracks'
import { cn } from '@renderer/lib/utils'

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
 * Subtitle sources of a video (`media:probe`). `single` (translate) or `multi` (extract).
 * Unsupported tracks are listed but disabled, with the reason. One source is preselected.
 * With `onLoose` (translate), the subtitle files next to the video are listed with the tracks
 * as one choice: `loose` is the path of the selected one.
 */
export function TrackPicker({
  path,
  mode,
  value,
  onChange,
  loose = null,
  onLoose,
  autoSelect = true
}: {
  path: string
  mode: 'single' | 'multi'
  value: readonly number[]
  onChange: (ids: number[]) => void
  loose?: string | null
  onLoose?: (file: LooseSubtitleInfo) => void
  autoSelect?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const probe = useProbe(path)
  const preferred = useSettings().data?.['tracks.preferredSourceLangs']

  const files = onLoose ? translatableLoose(probe.data?.looseSubtitles) : []

  useEffect(() => {
    if (!autoSelect || value.length > 0 || loose !== null || !probe.data) return
    const pick = pickSource(probe.data.subtitles, files, preferred ?? ['en'])
    if (pick?.origin === 'embedded') onChange([pick.id])
    else if (pick) {
      const file = files.find((f) => f.path === pick.path)
      if (file) onLoose?.(file)
    }
    // `files` is derived from `probe.data`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSelect, probe.data, preferred, value.length, loose, onChange, onLoose])

  if (probe.isPending)
    return <p className="text-sm text-muted-foreground">{t('translate.track.loading')}</p>
  if (probe.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(probe.error)}
      </p>
    )
  const tracks = probe.data.subtitles
  if (!tracks.some((tr) => tr.format !== null) && files.length === 0)
    return probe.data.mp4 ? (
      <div className="grid gap-1 text-sm">
        <p className="font-medium text-warning">{t('mp4.noTextTitle')}</p>
        <p className="text-muted-foreground">
          {t(mode === 'multi' ? 'mp4.noTextExtract' : 'mp4.noTextTranslate')}
        </p>
      </div>
    ) : (
      <p className="text-sm text-warning">
        {t(
          tracks.length === 0
            ? 'translate.track.noneEmpty'
            : tracks.every((tr) => tr.unsupported === 'image-based')
              ? 'translate.track.noneImage'
              : 'translate.track.none'
        )}
      </p>
    )

  const toggle = (id: number): void =>
    onChange(
      mode === 'single' ? [id] : value.includes(id) ? value.filter((x) => x !== id) : [...value, id]
    )

  const originTag = (key: 'embedded' | 'folder'): React.JSX.Element | null =>
    files.length > 0 ? (
      <span className="text-xs text-muted-foreground">{t(`translate.track.origin.${key}`)}</span>
    ) : null

  return (
    <div className="grid gap-2">
      <div
        role={mode === 'single' ? 'radiogroup' : 'group'}
        aria-label={t('translate.track.heading')}
        className="grid gap-1.5"
      >
        {tracks.map((tr) => {
          const disabled = tr.format === null
          const selected = value.includes(tr.id)
          return (
            <button
              key={tr.id}
              type="button"
              role={mode === 'single' ? 'radio' : 'checkbox'}
              aria-checked={selected}
              disabled={disabled}
              onClick={() => toggle(tr.id)}
              className={cn(
                'flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-left text-sm disabled:opacity-45',
                selected ? 'border-primary bg-primary-soft/40' : 'bg-background/40 hover:bg-accent'
              )}
            >
              {mode === 'multi' ? (
                <span
                  aria-hidden
                  className={cn(
                    'grid size-4 place-items-center rounded-md border',
                    selected && 'border-primary bg-primary text-primary-foreground'
                  )}
                >
                  {selected ? <Check className="size-3" strokeWidth={3} /> : null}
                </span>
              ) : null}
              <span className="font-medium">
                {tr.language
                  ? languageName(tr.language, i18n.language)
                  : t('translate.track.unknownLang')}
              </span>
              {originTag('embedded')}
              {tr.name ? <span className="text-muted-foreground">{tr.name}</span> : null}
              <span className="text-xs text-muted-foreground uppercase">
                {tr.format ?? tr.codecId}
              </span>
              {tr.eventCount !== undefined ? (
                <span className="text-xs text-muted-foreground">
                  {t('translate.track.events', { count: tr.eventCount })}
                </span>
              ) : null}
              <span className="ml-auto flex gap-1">
                {tr.default ? <Badge>{t('translate.track.default')}</Badge> : null}
                {tr.forced ? <Badge tone="muted">{t('translate.track.forced')}</Badge> : null}
                {tr.unsupported ? (
                  <Badge tone="warning">
                    {tr.unsupported === 'image-based'
                      ? t('translate.track.imageBased')
                      : t('translate.track.noParser')}
                  </Badge>
                ) : null}
              </span>
            </button>
          )
        })}
        {files.map((f) => {
          const selected = f.path === loose
          return (
            <button
              key={f.path}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onLoose?.(f)}
              className={cn(
                'flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-left text-sm',
                selected ? 'border-primary bg-primary-soft/40' : 'bg-background/40 hover:bg-accent'
              )}
            >
              <span className="font-medium">
                {f.language
                  ? languageName(f.language, i18n.language)
                  : t('translate.track.unknownLang')}
              </span>
              {originTag('folder')}
              <span
                className="data min-w-0 truncate text-muted-foreground"
                title={baseName(f.path)}
              >
                {baseName(f.path)}
              </span>
              <span className="text-xs text-muted-foreground uppercase">{f.format}</span>
              <span className="ml-auto flex gap-1">
                {f.forced ? <Badge tone="muted">{t('translate.track.forced')}</Badge> : null}
                {f.sdh ? <Badge tone="muted">{t('translate.track.sdh')}</Badge> : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
