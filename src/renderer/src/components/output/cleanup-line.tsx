import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { SubtitleCleanupOptions } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { type CleanupSupport } from '@renderer/lib/cleanup'
import { CleanupOptions } from './cleanup-options'

/** What the cleanup does, in the words of the line ("remove hearing-impaired text, …"). */
function cleanupSummary(value: SubtitleCleanupOptions, t: TFunction): string {
  const parts = [
    value.hearingImpaired
      ? t(
          value.keepLyrics ? 'cleanup.short.hearingImpairedLyrics' : 'cleanup.short.hearingImpaired'
        )
      : null,
    value.removeTags ? t('cleanup.short.removeTags') : null,
    value.removeEmoji ? t('cleanup.short.removeEmoji') : null
  ].filter((p): p is string => p !== null)
  return parts.length ? parts.join(', ') : t('cleanup.short.none')
}

/**
 * "Cleanup: remove hearing-impaired text · Change": the saved default in one line. Changing opens
 * the options below; the choice becomes the new default when the job starts.
 */
export function CleanupLine({
  value,
  support,
  onChange
}: {
  value: SubtitleCleanupOptions
  support: CleanupSupport
  onChange: (v: SubtitleCleanupOptions) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const unsupported = support === 'none'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className={unsupported ? 'text-muted-foreground' : undefined}>
          {unsupported
            ? t('cleanup.lineUnsupported')
            : t('cleanup.line', { value: cleanupSummary(value, t) })}
        </span>
        {unsupported ? null : (
          <>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <Button
              variant="link"
              size="inline"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              {t(open ? 'cleanup.close' : 'cleanup.change')}
            </Button>
          </>
        )}
      </p>
      {open && !unsupported ? (
        <CleanupOptions value={value} support={support} onChange={onChange} />
      ) : null}
    </div>
  )
}
