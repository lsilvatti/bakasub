import { useTranslation } from 'react-i18next'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { KeyForm } from '@renderer/components/forms/key-form'
import { useApiKeyStatus, useSetApiKey } from '@renderer/data/settings'
import { installableTools, useSidecarReport } from '@renderer/data/sidecars'

export function KeyStep(): React.JSX.Element {
  const { t } = useTranslation()
  const status = useApiKeyStatus()
  const save = useSetApiKey()
  const report = useSidecarReport().data
  // The download starts after the key; its consent dialog should not come as a surprise.
  const willAskForTools = !!report && !report.ready && installableTools(report.tools).length > 0
  return (
    <div className="grid gap-3">
      <KeyForm
        label={t('welcome.key.label')}
        primary={!status.data?.present}
        savedTone="success"
        placeholder="sk-or-v1-…"
        present={!!status.data?.present}
        noKeyring={status.data?.protection === 'none'}
        saving={save.isPending}
        error={save.error}
        onSave={(key) => save.mutateAsync(key)}
        guide={<GuideDialog id="openrouter-key" />}
      />
      {willAskForTools ? (
        <p className="text-xs text-muted-foreground">{t('welcome.key.toolsHint')}</p>
      ) : null}
    </div>
  )
}
