import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { installableTools, useSidecarReport } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { useConfirmedInstall } from './use-confirmed-install'
import { ToolLosses } from './tool-losses'

/**
 * Shown above every page while a tool the app used before has no usable copy. The download is
 * confirmed in the app first.
 */
export function ToolsNotice(): React.JSX.Element | null {
  const { t } = useTranslation()
  const tools = useSidecarReport().data?.tools ?? []
  const confirmed = useConfirmedInstall()
  if (!tools.some((tool) => tool.lost)) return null
  const names = installableTools(tools)

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm"
    >
      {/* The minimum width makes the action wrap below the text instead of squeezing it. */}
      <div className="grid min-w-[min(100%,16rem)] flex-1 gap-0.5">
        <p className="font-medium">{t('welcome.tools.heading')}</p>
        <ToolLosses tools={tools} />
        {confirmed.error ? (
          <p className="text-xs text-destructive">{errorMessage(confirmed.error)}</p>
        ) : null}
      </div>
      {names.length > 0 ? (
        <Button size="sm" disabled={confirmed.busy} onClick={() => confirmed.request(names)}>
          <Download />
          {confirmed.busy ? t('welcome.tools.installing') : t('welcome.tools.install')}
        </Button>
      ) : null}
      {confirmed.dialog}
    </div>
  )
}
