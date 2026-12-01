import { Hourglass } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { JobProgress } from '@shared/ipc-contract'
import { cn } from '@renderer/lib/utils'
import { useCountdown } from '@renderer/lib/use-countdown'

/** "Waiting for the rate limit · 12 s" for a job's `progress.waiting`. */
export function WaitLabel({
  waiting,
  className
}: {
  waiting: NonNullable<JobProgress['waiting']>
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const seconds = useCountdown(waiting.untilMs) ?? 0
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1 text-xs text-warning', className)}
      role="status"
    >
      <Hourglass className="size-3.5 shrink-0" />
      {/* At 0 the wait is over but the next event has not arrived yet: no "0 s". */}
      <span className="truncate">
        {seconds > 0
          ? t('wait.in', { label: t(`wait.${waiting.reason}`), seconds })
          : t(`wait.${waiting.reason}`)}
      </span>
    </span>
  )
}
