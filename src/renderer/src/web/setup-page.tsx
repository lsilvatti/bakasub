import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthSetupInput } from '@shared/web-api'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import { AccessForm } from './access-form'
import { AuthCard } from './auth-card'
import { authSession } from './auth'

/** First access to the server version: chooses how browsers sign in, like Sonarr/Radarr. */
export function WebSetupPage({
  legacyTokenRequired = authSession.legacyTokenRequired(),
  onSubmit = (input) => authSession.setup(input)
}: {
  legacyTokenRequired?: boolean
  onSubmit?: (input: AuthSetupInput) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const [legacyToken, setLegacyToken] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  return (
    <AuthCard title={t('auth.setup.title')} intro={t('auth.setup.body')}>
      <AccessForm
        initial={null}
        hasPassword={false}
        submitLabel={t('auth.setup.submit')}
        pendingLabel={t('auth.setup.submitting')}
        pending={pending}
        error={error}
        extra={
          legacyTokenRequired ? (
            <Field label={t('auth.setup.legacyToken')} hint={t('auth.setup.legacyTokenHint')}>
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={legacyToken}
                onChange={(e) => setLegacyToken(e.target.value)}
              />
            </Field>
          ) : null
        }
        onSubmit={(input) => {
          if (legacyTokenRequired && !legacyToken.trim()) {
            setError(null)
            return
          }
          setPending(true)
          setError(null)
          void onSubmit(
            legacyTokenRequired ? { ...input, legacyToken: legacyToken.trim() } : input
          ).then(
            () => setPending(false),
            (err: unknown) => {
              setPending(false)
              setError(err)
            }
          )
        }}
      />
    </AuthCard>
  )
}
