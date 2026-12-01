import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatDecimal } from '@renderer/lib/format'

/**
 * What the list as a whole says about timing. It sits above the results, so it is read before any
 * download button: a warning when none is a hash match, a quiet note about the others otherwise.
 */
export function SyncNotice({ hasHashMatch }: { hasHashMatch: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  if (hasHashMatch)
    return <p className="text-xs text-muted-foreground">{t('opensubtitles.syncNote')}</p>
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{t('opensubtitles.syncUnconfirmed')}</span>
    </p>
  )
}

/** One result whose frame rate differs from the video's. `id` lets the download button cite it. */
export function FrameRateWarning({
  id,
  subtitle,
  video
}: {
  id: string
  subtitle: number
  video: number
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const rate = (fps: number): string => formatDecimal(Math.round(fps * 1000) / 1000, i18n.language)
  return (
    <span className="flex items-start gap-1.5 text-xs text-warning">
      <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
      <span id={id}>
        {t('opensubtitles.fpsMismatch', { subtitle: rate(subtitle), video: rate(video) })}
      </span>
    </span>
  )
}
