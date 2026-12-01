import { useTranslation } from 'react-i18next'
import { Progress } from '@renderer/components/ui/tabs'
import { useSidecarProgress } from '@renderer/data/sidecars'

/** Download/extract progress, one bar per archive. */
export function InstallProgress({ active }: { active: boolean }): React.JSX.Element | null {
  const { t } = useTranslation()
  // Subscribed even while idle, so no event of an installation that just started is missed.
  const progress = Object.values(useSidecarProgress())
  if (!active) return null
  return (
    <>
      {progress.map((p) => (
        <div key={p.archive} className="grid gap-1 text-xs text-muted-foreground">
          <span>
            {p.archive} · {t(`welcome.tools.phase.${p.phase}`)}
          </span>
          {/* "done" is full even when the last byte count never matched the total. */}
          <Progress value={p.phase === 'done' ? 1 : p.total ? p.received / p.total : undefined} />
        </div>
      ))}
    </>
  )
}
