import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SidecarToolStatus } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { useInstallingSidecars, useInstallSidecars } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { InstallProgress } from './install-progress'

/**
 * ffmpeg is optional, so its download is offered only where an MP4 needs it. The request still
 * goes through the native consent dialog.
 */
export function FfmpegMissing({ tool }: { tool: SidecarToolStatus }): React.JSX.Element {
  const { t } = useTranslation()
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  if (tool.state === 'unsupported')
    return <p className="text-sm">{t('mp4.ffmpegManual', { version: tool.requiredVersion })}</p>
  return (
    <div className="grid gap-2">
      <Button
        size="sm"
        className="justify-self-start"
        disabled={installing}
        onClick={() => install.mutate([tool.name])}
      >
        <Download />
        {installing ? t('welcome.tools.installing') : t('mp4.ffmpegDownload')}
      </Button>
      <InstallProgress active={install.isPending} />
      {install.data?.outcome === 'declined' || install.data?.outcome === 'cancelled' ? (
        <p className="text-xs text-muted-foreground">{t('mp4.ffmpegDeclined')}</p>
      ) : null}
      {install.error ? (
        <p className="text-xs text-destructive">{errorMessage(install.error)}</p>
      ) : null}
    </div>
  )
}
