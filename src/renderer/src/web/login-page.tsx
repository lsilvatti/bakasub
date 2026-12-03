import { useState, type FormEvent } from 'react'
import { LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'
import { AuthCard } from './auth-card'
import { authSession } from './auth'

/** Web-only sign-in gate: user name and password for an httpOnly session cookie. */
export function WebLoginPage({
  onSubmit = (username, password) => authSession.login(username, password)
}: {
  onSubmit?: (username: string, password: string) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const ready = !!username.trim() && !!password

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!ready || pending) return
    setPending(true)
    setError(null)
    void onSubmit(username.trim(), password).then(
      () => {
        setPending(false)
        setPassword('')
      },
      (err: unknown) => {
        setPending(false)
        setError(err)
      }
    )
  }

  return (
    <AuthCard title={t('auth.login.title')}>
      <form onSubmit={submit} className="grid gap-4">
        <Field label={t('auth.username')}>
          <Input
            autoComplete="username"
            spellCheck={false}
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
        <Field label={t('auth.password')} error={error ? errorMessage(error) : undefined}>
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="default" disabled={pending || !ready}>
          <LogIn aria-hidden />
          {pending ? t('auth.login.submitting') : t('auth.login.submit')}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{t('auth.login.forgot')}</p>
    </AuthCard>
  )
}
