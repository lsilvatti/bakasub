import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthSetupInput } from '@shared/web-api'
import { AccessForm } from './access-form'
import { AuthCard } from './auth-card'
import { authSession } from './auth'

/** First access to the server version: chooses how browsers sign in. */
export function WebSetupPage({
  onSubmit = (input) => authSession.setup(input)
}: {
  onSubmit?: (input: AuthSetupInput) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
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
        onSubmit={(input) => {
          setPending(true)
          setError(null)
          void onSubmit(input).then(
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
