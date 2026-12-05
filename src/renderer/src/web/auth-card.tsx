import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { APP_LANGUAGES, type AppLanguage } from '@shared/ipc-contract'
import logo from '@renderer/assets/logo.svg'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { effectiveLanguage } from '@renderer/i18n/language'
import { languageName } from '@renderer/lib/languages'

/**
 * Frame of the web screens shown before the app (sign-in, setup): logo, language and a heading.
 * Settings are not loaded yet, so the language follows the browser until the person picks one.
 */
export function AuthCard({
  title,
  intro,
  children
}: {
  title: string
  intro?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const { t, i18n } = useTranslation()

  useEffect(() => {
    const lang = effectiveLanguage(null)
    if (i18n.language !== lang) void i18n.changeLanguage(lang)
  }, [i18n])

  return (
    <div className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,var(--primary-soft),transparent_60%)] p-4">
      <section
        aria-labelledby="web-auth-heading"
        className="grid w-full max-w-md min-w-0 gap-6 rounded-md border bg-card/92 p-4 shadow-xl sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <img src={logo} alt={t('appName')} className="h-8 w-auto shrink-0" draggable={false} />
          <Select
            value={
              (APP_LANGUAGES as readonly string[]).includes(i18n.language) ? i18n.language : 'en'
            }
            onValueChange={(v) => void i18n.changeLanguage(v as AppLanguage)}
          >
            <SelectTrigger aria-label={t('settings.general.language')} className="w-full sm:w-48">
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
          <h1 id="web-auth-heading" className="text-lg font-semibold tracking-tight">
            {title}
          </h1>
          {intro ? <p className="text-sm text-muted-foreground">{intro}</p> : null}
        </div>
        {children}
      </section>
    </div>
  )
}
