import { useTranslation } from 'react-i18next'
import type { JobStatus } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'

const TONE: Record<
  JobStatus,
  'muted' | 'primary' | 'violet' | 'warning' | 'success' | 'destructive'
> = {
  queued: 'muted',
  running: 'primary',
  'awaiting-confirmation': 'warning',
  completed: 'success',
  'completed-with-warnings': 'warning',
  failed: 'destructive',
  cancelled: 'muted',
  interrupted: 'destructive'
}

export function StatusPill({ status }: { status: JobStatus }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    // Keyed by status: a new state fades in over the old one instead of switching at once.
    <Badge key={status} tone={TONE[status]} className="shrink-0 animate-fade-in-quick">
      {t(`queue.pill.${status}`)}
    </Badge>
  )
}
