import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  installableTools,
  useInstallingSidecars,
  useInstallSidecars,
  useSidecarReport
} from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { ToolLosses } from './tool-losses'

/**
 * Shown above every page while a tool the app used before has no usable copy. The download still
 * goes through the native consent dialog.
 */
export function ToolsNotice(): React.JSX.Element | null {
  const { t } = useTranslation()
  const tools = useSidecarReport().data?.tools ?? []
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  if (!tools.some((tool) => tool.lost)) return null
  const names = installableTools(tools)

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm"
    >
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="font-medium">{t('welcome.tools.heading')}</p>
        <ToolLosses tools={tools} />
        {install.error ? (
          <p className="text-xs text-destructive">{errorMessage(install.error)}</p>
        ) : null}
      </div>
      {names.length > 0 ? (
        <Button size="sm" disabled={installing} onClick={() => install.mutate(names)}>
          <Download />
          {installing ? t('welcome.tools.installing') : t('welcome.tools.install')}
        </Button>
      ) : null}
    </div>
  )
}
