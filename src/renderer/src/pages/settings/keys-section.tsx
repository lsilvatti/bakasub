import { useState } from 'react'
import { Check, CheckCircle2, Copy, KeyRound, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { KeyForm } from '@renderer/components/forms/key-form'
import { NoKeyringWarning } from '@renderer/components/forms/no-keyring-warning'
import { Button } from '@renderer/components/ui/button'
import {
  useApiKeyStatus,
  useClearDashboardKey,
  useDashboardKeyStatus,
  useOpenSubtitlesStatus,
  useRotateDashboardKey,
  useSetApiKey,
  useSetOpenSubtitlesKey,
  useSetTmdbKey,
  useTmdbKeyStatus
} from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { isWebApp } from '@renderer/lib/runtime'
import { AccessSection } from './access-section'
import { OpenSubtitlesAccount } from './opensubtitles-account'

/** The OpenRouter key cannot be removed here: the app needs it (onboarding would open again). */
export function KeysSection(): React.JSX.Element {
  const { t } = useTranslation()
  const or = useApiKeyStatus()
  const setOr = useSetApiKey()
  const tmdb = useTmdbKeyStatus()
  const setTmdb = useSetTmdbKey()
  const os = useOpenSubtitlesStatus()
  const setOs = useSetOpenSubtitlesKey()
  // The vault protects every secret the same way; the OpenRouter key status reports it.
  const noKeyring = or.data?.protection === 'none'
  return (
    <div className="grid gap-6">
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('settings.keys.openrouter')}</h3>
          {!or.data?.present ? <GuideDialog id="openrouter-key" /> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t('settings.keys.openrouterHint')}</p>
        <KeyForm
          label={t('welcome.key.label')}
          primary
          placeholder="sk-or-v1-…"
          present={!!or.data?.present}
          noKeyring={noKeyring}
          saving={setOr.isPending}
          error={setOr.error}
          onSave={(key) => setOr.mutateAsync(key)}
        />
      </section>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('settings.keys.tmdb')}</h3>
          {!tmdb.data?.present ? <GuideDialog id="tmdb-key" /> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t('settings.keys.tmdbHint')}</p>
        <KeyForm
          label={t('welcome.tmdb.label')}
          present={!!tmdb.data?.present}
          saving={setTmdb.isPending}
          error={setTmdb.error}
          onSave={(key) => setTmdb.mutateAsync(key)}
          onRemove={() => setTmdb.mutate(null)}
        />
      </section>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('settings.keys.opensubtitles')}</h3>
          {!os.data?.keyPresent ? <GuideDialog id="opensubtitles-key" /> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t('settings.keys.opensubtitlesHint')}</p>
        <KeyForm
          label={t('settings.keys.opensubtitlesLabel')}
          present={!!os.data?.keyPresent}
          saving={setOs.isPending}
          error={setOs.error}
          onSave={(key) => setOs.mutateAsync(key)}
          onRemove={() => setOs.mutate(null)}
        />
        {os.data?.keyPresent ? (
          <>
            <OpenSubtitlesAccount username={os.data.username} />
            {/* One warning for the key and the password, instead of one per field. */}
            {noKeyring ? (
              <NoKeyringWarning>{t('settings.keys.opensubtitlesNoKeyring')}</NoKeyringWarning>
            ) : null}
          </>
        ) : null}
      </section>
      {isWebApp() ? (
        <>
          <AccessSection />
          <DashboardKeySection />
        </>
      ) : null}
    </div>
  )
}

function DashboardKeySection(): React.JSX.Element {
  const { t } = useTranslation()
  const status = useDashboardKeyStatus()
  const rotate = useRotateDashboardKey()
  const clear = useClearDashboardKey()
  const [revealedKey, setRevealedKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const handleRotate = (): void => {
    setCopied(false)
    void rotate.mutateAsync().then(
      (res) => setRevealedKey(res.key),
      () => undefined
    )
  }

  const handleClear = (): void => {
    setCopied(false)
    void clear.mutateAsync().then(
      () => setRevealedKey(null),
      () => undefined
    )
  }

  const copyKey = (): void => {
    if (!revealedKey) return
    void navigator.clipboard?.writeText(revealedKey).then(
      () => setCopied(true),
      () => undefined
    )
  }

  const err = rotate.error ?? clear.error

  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{t('settings.keys.dashboard')}</h3>
      <p className="text-xs text-muted-foreground">{t('settings.keys.dashboardHint')}</p>
      {status.data?.present ? (
        <div className="flex flex-wrap items-center gap-3 border-y py-2">
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
          <span className="text-sm">{t('settings.keys.dashboardActive')}</span>
          <span className="ml-auto flex flex-wrap gap-1">
            <Button size="sm" disabled={rotate.isPending} onClick={handleRotate}>
              <RefreshCw aria-hidden className={rotate.isPending ? 'animate-spin' : ''} />
              {rotate.isPending
                ? t('settings.keys.dashboardRotating')
                : t('settings.keys.dashboardRotate')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={clear.isPending}
              onClick={handleClear}
            >
              {t('keyForm.remove')}
            </Button>
          </span>
        </div>
      ) : (
        <div>
          <Button variant="outline" disabled={rotate.isPending} onClick={handleRotate}>
            <KeyRound aria-hidden />
            {rotate.isPending
              ? t('settings.keys.dashboardRotating')
              : t('settings.keys.dashboardGenerate')}
          </Button>
        </div>
      )}
      {revealedKey ? (
        <div className="grid gap-2 rounded-md bg-muted/60 px-3 py-2.5">
          <p className="text-xs text-muted-foreground">{t('settings.keys.dashboardCopyHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="data min-w-0 flex-1 break-all text-xs select-all">{revealedKey}</code>
            <Button type="button" size="sm" variant="outline" onClick={copyKey}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? t('settings.keys.dashboardCopied') : t('settings.keys.dashboardCopy')}
            </Button>
          </div>
        </div>
      ) : null}
      {err ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(err)}
        </p>
      ) : null}
    </section>
  )
}
