import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthSetupInput } from '@shared/web-api'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'
import { IpcCallError } from '@renderer/lib/ipc'
import { AccessForm } from './access-form'
import { AuthCard } from './auth-card'
import { authSession } from './auth'

/**
 * First access to the server version: chooses how browsers sign in. The one-time code from the
 * server log proves this browser belongs to whoever runs the server.
 */
export function WebSetupPage({
  onSubmit = (input) => authSession.setup(input)
}: {
  onSubmit?: (input: AuthSetupInput) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const [setupCode, setSetupCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const wrongCode = error instanceof IpcCallError && error.code === 'INVALID_SETUP_CODE'

  return (
    <AuthCard title={t('auth.setup.title')} intro={t('auth.setup.body')}>
      <AccessForm
        initial={null}
        hasPassword={false}
        leading={
          <Field
            label={t('auth.setup.code')}
            hint={wrongCode ? undefined : t('auth.setup.codeHint')}
            error={wrongCode ? errorMessage(error) : undefined}
          >
            <Input
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              autoFocus
              maxLength={64}
              className="font-mono"
              value={setupCode}
              onChange={(e) => setSetupCode(e.target.value)}
            />
          </Field>
        }
        canSubmit={!!setupCode.trim()}
        submitLabel={t('auth.setup.submit')}
        pendingLabel={t('auth.setup.submitting')}
        pending={pending}
        error={wrongCode ? null : error}
        onSubmit={(input) => {
          setPending(true)
          setError(null)
          void onSubmit({ ...input, setupCode: setupCode.trim() }).then(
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
