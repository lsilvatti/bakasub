import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { useExportPresets } from '@renderer/data/presets'
import { errorMessage } from '@renderer/i18n/error-message'

/** Exports this one preset through the native save dialog. */
export function ExportButton({ id }: { id: string }): React.JSX.Element {
  const { t } = useTranslation()
  const exp = useExportPresets()
  return (
    <Button
      type="button"
      size="sm"
      disabled={exp.isPending}
      onClick={() =>
        exp.mutate([id], {
          onSuccess: (r) => {
            if (r.path) toast.success(t('presets.exported', { count: r.count }))
          },
          onError: (err) => toast.error(errorMessage(err))
        })
      }
    >
      <Download aria-hidden />
      {t('presets.export')}
    </Button>
  )
}
