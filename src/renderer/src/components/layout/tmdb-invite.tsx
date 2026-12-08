import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { useJobs } from '@renderer/data/jobs'
import { useSetting } from '@renderer/data/preferences'
import { useTmdbKeyStatus } from '@renderer/data/settings'

/**
 * Shown once the first translation is done, while there is no TMDB key: the key is an
 * improvement, not part of the setup. "Not now" is remembered; adding the key hides it too.
 */
export function TmdbInvite({ visible }: { visible: boolean }): React.JSX.Element | null {
  const { t } = useTranslation()
  const jobs = useJobs().data
  const key = useTmdbKeyStatus().data
  const [dismissed, setDismissed] = useSetting('tmdb.inviteDismissed')
  // Latched: clearing the queue before the person visits Translate must not cancel the invite.
  const [translated, setTranslated] = useState(false)
  const done = jobs?.some(
    (j) => j.kind !== 'extract' && j.kind !== 'mux' && j.status.startsWith('completed')
  )
  if (done && !translated) setTranslated(true)
  // `dismissed` is undefined while the settings load: nothing flashes before they arrive.
  if (!visible || !translated || key === undefined || key.present || dismissed !== false)
    return null

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-primary-soft/40 px-4 py-2 text-sm">
      {/* The minimum width makes the actions wrap below the text instead of squeezing it. */}
      <div className="grid min-w-[min(100%,16rem)] flex-1 gap-0.5">
        <p className="font-medium">{t('tmdbInvite.heading')}</p>
        <p className="text-xs text-muted-foreground">{t('tmdbInvite.body')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
          {t('tmdbInvite.later')}
        </Button>
        <Button size="sm" asChild>
          <Link to="/settings" search={{ tab: 'keys' }}>
            {t('tmdbInvite.add')}
          </Link>
        </Button>
      </div>
    </div>
  )
}
