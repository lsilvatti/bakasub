import { useTranslation } from 'react-i18next'
import type { JobMemoryMode } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'

/**
 * The cache choice of a cost review, as a link: following it re-estimates, so the new cost is on
 * screen before anything is confirmed.
 */
export function CacheChoice({
  skipped,
  available,
  onChange,
  disabled
}: {
  /** The estimate ignored the cache. */
  skipped: boolean
  /** Some lines come from the cache, so ignoring it changes something. */
  available: boolean
  onChange: (memory: JobMemoryMode) => void
  disabled?: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!skipped && !available) return null
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {skipped ? <p className="text-sm text-muted-foreground">{t('jobs.memory.on')}</p> : null}
      <Button
        variant="link"
        size="inline"
        disabled={disabled}
        onClick={() => onChange(skipped ? 'use' : 'skip')}
      >
        {t(skipped ? 'preflight.useCache' : 'preflight.skipCache')}
      </Button>
    </div>
  )
}
