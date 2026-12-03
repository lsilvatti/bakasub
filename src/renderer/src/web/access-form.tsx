import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AUTH_PASSWORD_MIN_LENGTH,
  type AuthConfigInput,
  type AuthMethod,
  type AuthRequired,
  type AuthSettings
} from '@shared/web-api'
import { Button } from '@renderer/components/ui/button'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { errorMessage } from '@renderer/i18n/error-message'

/**
 * How the browser signs in, the Sonarr/Radarr way: no sign-in, or a user name and a password
 * that may be skipped on the local network. Shared by the setup screen and Settings → Keys.
 */
export function AccessForm({
  initial,
  hasPassword,
  submitLabel,
  pendingLabel,
  pending,
  error,
  extra,
  onSubmit
}: {
  initial: AuthSettings | null
  /** A password is saved: the field may stay empty to keep it (same user only). */
  hasPassword: boolean
  submitLabel: string
  pendingLabel: string
  pending: boolean
  error: unknown
  /** Fields shown above the submit button (the old access token on setup). */
  extra?: ReactNode
  onSubmit: (input: AuthConfigInput) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [method, setMethod] = useState<AuthMethod>(initial?.method ?? 'forms')
  const [required, setRequired] = useState<AuthRequired>(initial?.required ?? 'enabled')
  const [username, setUsername] = useState(initial?.username ?? '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')

  const forms = method === 'forms'
  const user = username.trim()
  const keepsPassword = hasPassword && user === (initial?.username ?? '')
  const passwordShort = !!password && password.length < AUTH_PASSWORD_MIN_LENGTH
  const mismatch = !!confirm && confirm !== password
  const ready =
    !forms ||
    (!!user &&
      !passwordShort &&
      confirm === password &&
      (keepsPassword || password.length >= AUTH_PASSWORD_MIN_LENGTH))

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!ready || pending) return
    onSubmit(
      forms
        ? { method, required, username: user, ...(password ? { password } : {}) }
        : { method, required }
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label={t('auth.access.method')}>
        <Select value={method} onValueChange={(v) => setMethod(v as AuthMethod)}>
          <SelectTrigger aria-label={t('auth.access.method')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="forms">{t('auth.access.methodForms')}</SelectItem>
            <SelectItem value="none">{t('auth.access.methodNone')}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {forms ? (
        <>
          <Field
            label={t('auth.access.required')}
            hint={
              required === 'disabledForLocalAddresses' ? t('auth.access.localProxyHint') : undefined
            }
          >
            <Select value={required} onValueChange={(v) => setRequired(v as AuthRequired)}>
              <SelectTrigger aria-label={t('auth.access.required')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="enabled">{t('auth.access.requiredAlways')}</SelectItem>
                <SelectItem value="disabledForLocalAddresses">
                  {t('auth.access.requiredExceptLocal')}
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('auth.username')}>
            <Input
              autoComplete="username"
              spellCheck={false}
              maxLength={64}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <Field
            label={hasPassword ? t('auth.access.newPassword') : t('auth.password')}
            hint={
              keepsPassword
                ? t('auth.access.keepPassword')
                : t('auth.access.passwordHint', { min: AUTH_PASSWORD_MIN_LENGTH })
            }
            error={
              passwordShort
                ? t('auth.access.passwordHint', { min: AUTH_PASSWORD_MIN_LENGTH })
                : undefined
            }
          >
            <Input
              type="password"
              autoComplete="new-password"
              maxLength={256}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field
            label={t('auth.access.confirmPassword')}
            error={mismatch ? t('auth.access.mismatch') : undefined}
          >
            <Input
              type="password"
              autoComplete="new-password"
              maxLength={256}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
        </>
      ) : (
        <p role="note" className="text-xs text-warning">
          {t('auth.access.noneWarning')}
        </p>
      )}
      {extra}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(error)}
        </p>
      ) : null}
      <Button type="submit" variant="default" disabled={pending || !ready}>
        {pending ? pendingLabel : submitLabel}
      </Button>
    </form>
  )
}
