import { CheckCircle2, Download, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SidecarState, SidecarToolStatus } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/tabs'
import {
  installableTools,
  useInstallingSidecars,
  useInstallSidecars,
  useSidecarProgress,
  useSidecarReport
} from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'

const badgeTone = (tool: SidecarToolStatus): 'success' | 'warning' | 'muted' => {
  if (tool.state === 'unsupported' || (!tool.required && !tool.source)) return 'muted'
  return tool.state === 'ok' || !tool.required ? 'success' : 'warning'
}

/** Optional tools are never "missing" or "out of date": the app does not offer to fetch them. */
const badgeKey = (tool: SidecarToolStatus): SidecarState | 'optional' => {
  if (tool.required || tool.state === 'unsupported') return tool.state
  return tool.source ? 'ok' : 'optional'
}

/** Tool list with origin and state, installer (native consent in the Main) and progress. */
export function ToolsPanel(): React.JSX.Element {
  const { t } = useTranslation()
  const report = useSidecarReport()
  const install = useInstallSidecars()
  const installing = useInstallingSidecars()
  const progress = Object.values(useSidecarProgress())
  const tools = report.data?.tools ?? []
  const missing = installableTools(tools)

  return (
    <div className="grid gap-3">
      <ul className="grid gap-1.5">
        {tools.map((tool) => (
          <li key={tool.name} className="grid gap-0.5 text-sm">
            <div className="flex items-center gap-2">
              <span className="font-medium">{tool.name}</span>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {/* Missing: the version the download would bring, if there is one. */}
                {tool.installedVersion ?? (tool.required ? tool.requiredVersion : null)}
              </span>
              <Badge className="ml-auto" tone={badgeTone(tool)}>
                {t(`welcome.tools.state.${badgeKey(tool)}`)}
              </Badge>
            </div>
            {tool.source === 'system' ? (
              <span className="text-xs text-muted-foreground">
                {t('welcome.tools.source.system')} ·{' '}
                <span className="font-mono break-all">{tool.path}</span>
              </span>
            ) : tool.source === 'downloaded' ? (
              <span className="text-xs text-muted-foreground">
                {t('welcome.tools.source.downloaded')}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {report.data?.offline ? (
        <p className="flex items-center gap-2 text-xs text-warning">
          <WifiOff className="size-3.5" />
          {t('welcome.tools.offline')}
        </p>
      ) : null}
      {report.data?.ready ? (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 className="size-4" />
          {t('welcome.tools.ready')}
        </p>
      ) : missing.length > 0 ? (
        <div className="grid gap-2">
          <Button
            variant="default"
            className="justify-self-start"
            disabled={installing}
            onClick={() => install.mutate(missing)}
          >
            <Download />
            {installing ? t('welcome.tools.installing') : t('welcome.tools.install')}
          </Button>
          {install.isPending
            ? progress.map((p) => (
                <div key={p.archive} className="grid gap-1 text-xs text-muted-foreground">
                  <span>
                    {p.archive} · {t(`welcome.tools.phase.${p.phase}`)}
                  </span>
                  {/* "done" is full even when the last byte count never matched the total. */}
                  <Progress
                    value={p.phase === 'done' ? 1 : p.total ? p.received / p.total : undefined}
                  />
                </div>
              ))
            : null}
          {install.data?.outcome === 'declined' || install.data?.outcome === 'cancelled' ? (
            <p className="text-xs text-muted-foreground">{t('welcome.tools.declined')}</p>
          ) : null}
          {install.error ? (
            <p role="alert" className="text-xs text-destructive">
              {errorMessage(install.error)}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
