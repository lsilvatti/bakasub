import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SidecarToolStatus } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { errorMessage } from '@renderer/i18n/error-message'
import { useConfirmedInstall } from './use-confirmed-install'
import { InstallProgress } from './install-progress'

/**
 * ffmpeg is optional, so its download is offered only where an MP4 needs it. The download is
 * confirmed in the app first.
 */
export function FfmpegMissing({ tool }: { tool: SidecarToolStatus }): React.JSX.Element {
  const { t } = useTranslation()
  const confirmed = useConfirmedInstall()
  if (tool.state === 'unsupported')
    return <p className="text-sm">{t('mp4.ffmpegManual', { version: tool.requiredVersion })}</p>
  return (
    <div className="grid gap-2">
      <Button
        size="sm"
        className="justify-self-start"
        disabled={confirmed.busy}
        onClick={() => confirmed.request([tool.name])}
      >
        <Download />
        {confirmed.busy ? t('welcome.tools.installing') : t('mp4.ffmpegDownload')}
      </Button>
      {confirmed.dialog}
      <InstallProgress active={confirmed.install.isPending} />
      {confirmed.declined ? (
        <p className="text-xs text-muted-foreground">{t('mp4.ffmpegDeclined')}</p>
      ) : null}
      {confirmed.error ? (
        <p className="text-xs text-destructive">{errorMessage(confirmed.error)}</p>
      ) : null}
    </div>
  )
}
