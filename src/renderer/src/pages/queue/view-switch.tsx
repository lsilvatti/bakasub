import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'

export type QueueView = 'queue' | 'history'

const VIEWS: readonly QueueView[] = ['queue', 'history']

/**
 * Queue or History, at the start of the toolbar of both views. The Queue holds what is running
 * or waiting plus what finished and was not removed; History holds every finished job.
 */
export function ViewSwitch({
  view,
  onChange
}: {
  view: QueueView
  onChange: (view: QueueView) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      role="tablist"
      aria-label={t('queue.view.label')}
      className="flex shrink-0 gap-1 border-r pr-3 text-sm"
    >
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => view !== v && onChange(v)}
          className={cn(
            'inline-flex min-h-9 items-center rounded-md px-2.5 py-1 whitespace-nowrap sm:min-h-0 sm:px-2.5 [@media(pointer:coarse)]:min-h-9',
            view === v
              ? 'bg-accent font-semibold text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t(`queue.view.${v}`)}
        </button>
      ))}
    </div>
  )
}
