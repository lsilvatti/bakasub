import { useId, useRef } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'

/**
 * Write-only API key control for media-server integrations: the saved secret never comes back,
 * so the UI shows "Key saved" with Replace / Remove actions. Draft values are committed by the
 * parent form's Save action.
 */
export function IntegrationKeyField({
  present,
  disabled = false,
  placeholder,
  value,
  editing,
  busy = false,
  error,
  onChange,
  onStartReplace,
  onCancelReplace,
  onRemove
}: {
  present: boolean
  disabled?: boolean
  placeholder: string
  value: string
  editing: boolean
  busy?: boolean
  error: unknown
  onChange: (value: string) => void
  onStartReplace: () => void
  onCancelReplace: () => void
  onRemove: () => Promise<unknown> | void
}): React.JSX.Element {
  const { t } = useTranslation()
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const showSaved = present && !editing

  const handleStartReplace = (): void => {
    onStartReplace()
    queueMicrotask(() => inputRef.current?.focus())
  }

  return (
    <div className="grid gap-1.5">
      {showSaved ? (
        <span className="text-[13px] font-medium">{t('settings.integrations.apiKey')}</span>
      ) : (
        <label htmlFor={inputId} className="text-[13px] font-medium">
          {t('settings.integrations.apiKey')}
        </label>
      )}

      {showSaved ? (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5 border-y py-2 text-[13px]">
            <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
            <span>{t('keyForm.saved')}</span>
            <span className="ml-auto flex gap-1">
              <Button size="sm" disabled={disabled || busy} onClick={handleStartReplace}>
                {t('keyForm.replace')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={disabled || busy}
                onClick={() => void onRemove()}
              >
                {t('keyForm.remove')}
              </Button>
            </span>
          </div>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {errorMessage(error)}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            <Input
              ref={inputRef}
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled || busy}
              placeholder={placeholder}
              value={value}
              aria-invalid={error ? true : undefined}
              onChange={(e) => onChange(e.target.value)}
            />
            {editing ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={onCancelReplace}>
                {t('actions.cancel')}
              </Button>
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {errorMessage(error)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
