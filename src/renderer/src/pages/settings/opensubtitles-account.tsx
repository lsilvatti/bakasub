import { useState, type FormEvent } from 'react'
import { CheckCircle2, LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import { useOpenSubtitlesLogin } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'

export function OpenSubtitlesAccount({ username }: { username: string | null }): React.JSX.Element {
  const { t } = useTranslation()
  const login = useOpenSubtitlesLogin()
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!user.trim() || !password) return
    login.mutate(
      { username: user.trim(), password },
      {
        onSuccess: () => {
          setUser('')
          setPassword('')
        }
      }
    )
  }

  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-medium">{t('settings.keys.opensubtitlesAccount')}</h4>
      <p className="text-xs text-muted-foreground">{t('settings.keys.opensubtitlesAccountHint')}</p>
      {username ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-background/40 px-3 py-2">
          <CheckCircle2 aria-hidden className="size-4 text-muted-foreground" />
          <span className="text-sm">{t('settings.keys.connectedAs', { username })}</span>
          <Button
            size="sm"
            variant="destructive"
            className="ml-auto"
            disabled={login.isPending}
            onClick={() => login.mutate(null)}
          >
            {t('settings.keys.disconnect')}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t('settings.keys.username')} hint={t('settings.keys.usernameHint')}>
              <Input
                autoComplete="off"
                spellCheck={false}
                value={user}
                onChange={(e) => setUser(e.target.value)}
              />
            </Field>
            <Field
              label={t('settings.keys.password')}
              error={login.error ? errorMessage(login.error) : undefined}
            >
              <Input
                type="password"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </div>
          <div>
            <Button type="submit" disabled={login.isPending || !user.trim() || !password}>
              <LogIn />
              {login.isPending ? t('settings.keys.connecting') : t('settings.keys.connect')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
