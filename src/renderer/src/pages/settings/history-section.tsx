import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DeleteConfirmDialog } from '@renderer/components/jobs/delete-confirm-dialog'
import { Button } from '@renderer/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { usePurgeHistory } from '@renderer/data/job-history'
import { errorMessage } from '@renderer/i18n/error-message'

const AGES: readonly number[] = [30, 90, 180, 365]

/**
 * Permanent deletion of old records, like the translation cache's cleanup. Only jobs already
 * removed from the Queue go; the one-by-one deletion is in the Queue's History view.
 */
export function HistorySection(): React.JSX.Element {
  const { t } = useTranslation()
  const purge = usePurgeHistory()
  const [days, setDays] = useState(90)
  const [asking, setAsking] = useState(false)

  const confirm = (): void =>
    purge.mutate(days, {
      onSuccess: ({ deleted }) => {
        setAsking(false)
        if (deleted === 0) toast.info(t('settings.history.none'))
        else toast.success(t('settings.history.done', { count: deleted }))
      },
      onError: (err) => {
        setAsking(false)
        toast.error(errorMessage(err))
      }
    })

  return (
    <div className="grid gap-4">
      <p className="max-w-[65ch] text-sm text-muted-foreground">{t('settings.history.body')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">{t('settings.history.prune')}</span>
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('settings.history.prune')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AGES.map((d) => (
              <SelectItem key={d} value={String(d)}>
                {t('settings.history.days', { count: d })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" disabled={purge.isPending} onClick={() => setAsking(true)}>
          {t('settings.history.apply')}
        </Button>
      </div>
      <DeleteConfirmDialog
        open={asking}
        onOpenChange={(open) => !purge.isPending && setAsking(open)}
        title={t('settings.history.confirmTitle')}
        confirmLabel={t('settings.history.apply')}
        pending={purge.isPending}
        onConfirm={confirm}
      >
        <p>{t('settings.history.confirmBody', { count: days })}</p>
      </DeleteConfirmDialog>
    </div>
  )
}
