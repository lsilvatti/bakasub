import { useEffect, useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { APP_LANGUAGES, type AppLanguage } from '@shared/ipc-contract'
import logo from '@renderer/assets/logo.svg'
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
import { effectiveLanguage } from '@renderer/i18n/language'
import { languageName } from '@renderer/lib/languages'
import { authSession } from './auth'

/**
 * Web-only sign-in gate: exchanges the server's admin token (`BAKASUB_ADMIN_TOKEN` or the
 * first-boot token printed in the server log) for an httpOnly session cookie.
 */
export function WebLoginPage({
  onSubmit = (token) => authSession.login(token)
}: {
  onSubmit?: (token: string) => Promise<void>
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [token, setToken] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    const lang = effectiveLanguage(null)
    if (i18n.language !== lang) void i18n.changeLanguage(lang)
  }, [i18n])

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    const trimmed = token.trim()
    if (!trimmed || pending) return
    setPending(true)
    setError(null)
    void onSubmit(trimmed).then(
      () => {
        setPending(false)
        setToken('')
      },
      (err: unknown) => {
        setPending(false)
        setError(err)
      }
    )
  }

  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(ellipse_at_top,var(--primary-soft),transparent_60%)] p-4">
      <section
        aria-labelledby="web-login-heading"
        className="grid w-full max-w-sm gap-5 rounded-md border bg-card/92 p-6 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3">
          <img src={logo} alt={t('appName')} className="h-7 w-auto" draggable={false} />
          <Select
            value={
              (APP_LANGUAGES as readonly string[]).includes(i18n.language) ? i18n.language : 'en'
            }
            onValueChange={(v) => void i18n.changeLanguage(v as AppLanguage)}
          >
            <SelectTrigger aria-label={t('settings.general.language')} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {APP_LANGUAGES.map((l) => (
                <SelectItem key={l} value={l} lang={l}>
                  {languageName(l, l)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1">
          <h1 id="web-login-heading" className="text-lg font-semibold tracking-tight">
            {t('auth.login.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('auth.login.body')}</p>
        </div>
        <form onSubmit={submit} className="grid gap-4">
          <Field label={t('auth.login.tokenLabel')} error={error ? errorMessage(error) : undefined}>
            <Input
              type="password"
              autoComplete="current-password"
              spellCheck={false}
              autoFocus
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="default" disabled={pending || !token.trim()}>
            <KeyRound aria-hidden />
            {pending ? t('auth.login.submitting') : t('auth.login.submit')}
          </Button>
        </form>
      </section>
    </div>
  )
}
