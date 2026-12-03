import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { errorMessage } from '@renderer/i18n/error-message'
import { AccessForm } from '@renderer/web/access-form'
import {
  useAccessConfig,
  useSaveAccessConfig,
  useSignOutEverywhere
} from '@renderer/web/access-config'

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
      {settings?.method === 'forms' ? <SignOutEverywhere /> : null}
    </section>
  )
}

/** Sign-in on: ends every other browser's session (also after a restart); this one stays in. */
function SignOutEverywhere(): React.JSX.Element {
  const { t } = useTranslation()
  const signOut = useSignOutEverywhere()

  return (
    <div className="mt-2 grid gap-2">
      <p className="text-xs text-muted-foreground">{t('settings.keys.signOutOthersHint')}</p>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          {signOut.isPending
            ? t('settings.keys.signOutOthersPending')
            : t('settings.keys.signOutOthers')}
        </Button>
      </div>
      {signOut.isSuccess ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('settings.keys.signOutOthersDone')}
        </p>
      ) : null}
      {signOut.error ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(signOut.error)}
        </p>
      ) : null}
    </div>
  )
}
