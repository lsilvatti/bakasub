import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessForm } from '@renderer/web/access-form'
import { useAccessConfig, useSaveAccessConfig } from '@renderer/web/access-config'

/** Web UI only: how browsers sign in (no sign-in, or user and password). */
export function AccessSection(): React.JSX.Element {
  const { t } = useTranslation()
  const config = useAccessConfig()
  const save = useSaveAccessConfig()
  const [saved, setSaved] = useState(false)
  const settings = config.data ?? null

  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{t('settings.keys.access')}</h3>
      <p className="text-xs text-muted-foreground">{t('settings.keys.accessHint')}</p>
      {config.isSuccess ? (
        <AccessForm
          // Remount with the saved values, so the password fields start empty again.
          key={JSON.stringify(settings)}
          initial={settings}
          hasPassword={!!settings?.username}
          askCurrentPassword={settings?.method === 'forms'}
          submitLabel={t('settings.keys.accessSave')}
          pendingLabel={t('settings.keys.accessSaving')}
          pending={save.isPending}
          error={save.error}
          onSubmit={(input) => {
            setSaved(false)
            void save.mutateAsync(input).then(
              () => setSaved(true),
              () => undefined
            )
          }}
        />
      ) : null}
      {saved ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('settings.keys.accessSaved')}
        </p>
      ) : null}
      {config.error ? (
        <p role="alert" className="text-xs text-destructive">
          {t('settings.keys.accessLoadError')}
        </p>
      ) : null}
    </section>
  )
}
