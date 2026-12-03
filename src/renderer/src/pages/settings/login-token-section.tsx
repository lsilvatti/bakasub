import { useState } from 'react'
import { Check, Copy, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { errorMessage } from '@renderer/i18n/error-message'
import { useAdminToken, useRotateAdminToken } from '@renderer/web/admin-token'

const MASK = '••••••••••••••••'

/** Web UI only: the access token used to sign in, hidden until asked for. */
export function LoginTokenSection(): React.JSX.Element {
  const { t } = useTranslation()
  const token = useAdminToken()
  const rotate = useRotateAdminToken()
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState(false)
  const [rotated, setRotated] = useState(false)
  const value = token.data?.token

  const copy = (): void => {
    if (!value) return
    void navigator.clipboard?.writeText(value).then(
      () => setCopied(true),
      () => undefined
    )
  }

  const handleRotate = (): void => {
    setCopied(false)
    void rotate.mutateAsync().then(
      () => {
        setShown(true)
        setRotated(true)
      },
      () => undefined
    )
  }

  const err = token.error ?? rotate.error

  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{t('settings.keys.loginToken')}</h3>
      <p className="text-xs text-muted-foreground">
        {token.data?.fixed ? t('settings.keys.loginTokenFixed') : t('settings.keys.loginTokenHint')}
      </p>
      {value ? (
        <div className="flex flex-wrap items-center gap-2 border-y py-2">
          <code className="data min-w-0 flex-1 break-all text-xs select-all">
            {shown ? value : MASK}
          </code>
          <span className="flex gap-1">
            <Button type="button" size="sm" variant="outline" onClick={() => setShown((s) => !s)}>
              {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              {shown ? t('settings.keys.loginTokenHide') : t('settings.keys.loginTokenShow')}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={copy}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? t('settings.keys.loginTokenCopied') : t('settings.keys.loginTokenCopy')}
            </Button>
            {token.data?.fixed ? null : (
              <Button type="button" size="sm" disabled={rotate.isPending} onClick={handleRotate}>
                <RefreshCw aria-hidden className={rotate.isPending ? 'animate-spin' : ''} />
                {rotate.isPending
                  ? t('settings.keys.loginTokenRotating')
                  : t('settings.keys.loginTokenRotate')}
              </Button>
            )}
          </span>
        </div>
      ) : null}
      {rotated ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('settings.keys.loginTokenRotated')}
        </p>
      ) : null}
      {err ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(err)}
        </p>
      ) : null}
    </section>
  )
}
