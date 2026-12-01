import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FfmpegMissing } from '@renderer/components/sidecars/ffmpeg-missing'
import { useMissingFfmpeg } from '@renderer/data/sidecars'

/**
 * Shown before starting something with an MP4 source: what its subtitles lose and, when they have
 * to be extracted and there is no ffmpeg, its download. Block the start with `useNeedsFfmpeg`.
 */
export function Mp4Notice({
  extracts = false,
  keepsOriginals = false
}: {
  /** A subtitle will be extracted from the MP4. */
  extracts?: boolean
  /** The MP4's own subtitles go into the new MKV. */
  keepsOriginals?: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const missing = useMissingFfmpeg()
  if (!extracts && !keepsOriginals) return null
  return (
    <div className="grid gap-3">
      {extracts && missing ? (
        <div role="alert" className="grid gap-2">
          {missing.state === 'unsupported' ? null : (
            <p className="text-sm font-medium">{t('mp4.ffmpegNeeded')}</p>
          )}
          <FfmpegMissing tool={missing} />
        </div>
      ) : null}
      <div
        role="note"
        className="flex gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning"
      >
        <Info className="mt-0.5 size-4 shrink-0" />
        <div className="grid gap-1">
          {extracts ? <p>{t('mp4.extracted')}</p> : null}
          {keepsOriginals ? <p>{t('mp4.originals')}</p> : null}
        </div>
      </div>
    </div>
  )
}
