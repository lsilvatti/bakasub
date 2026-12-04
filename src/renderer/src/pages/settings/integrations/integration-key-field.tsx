import { useId, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'

/**
 * Write-only API key control for media-server integrations: the saved secret never comes back,
 * so the UI shows "Key saved" with Replace / Remove actions.
 */
export function IntegrationKeyField({
  present,
  disabled = false,
  placeholder,
  saving,
  error,
  onSave,
  onRemove
}: {
  present: boolean
  disabled?: boolean
  placeholder: string
  saving: boolean
  error: unknown
  onSave: (key: string) => Promise<unknown>
  onRemove: () => Promise<unknown> | void
}): React.JSX.Element {
  const { t } = useTranslation()
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  const showSaved = present && !editing

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    const key = value.trim()
    if (!key || disabled || saving) return
    void onSave(key).then(
      () => {
        setValue('')
        setEditing(false)
      },
      () => undefined
    )
  }

  const startReplace = (): void => {
    setEditing(true)
    queueMicrotask(() => inputRef.current?.focus())
  }

  const cancelReplace = (): void => {
    setEditing(false)
    setValue('')
  }

  const handleRemove = (): void => {
    setEditing(false)
    setValue('')
    void onRemove()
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
        <div className="flex flex-wrap items-center gap-2.5 border-y py-2 text-[13px]">
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
          <span>{t('keyForm.saved')}</span>
          <span className="ml-auto flex gap-1">
            <Button size="sm" disabled={disabled || saving} onClick={startReplace}>
              {t('keyForm.replace')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={disabled || saving}
              onClick={handleRemove}
            >
              {t('keyForm.remove')}
            </Button>
          </span>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <Input
            ref={inputRef}
            id={inputId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled || saving}
            placeholder={placeholder}
            value={value}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setValue(e.target.value)}
          />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {errorMessage(error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="outline" disabled={disabled || saving || !value.trim()}>
              {saving ? t('settings.integrations.savingKey') : t('settings.integrations.saveKey')}
            </Button>
            {editing ? (
              <Button type="button" variant="ghost" disabled={saving} onClick={cancelReplace}>
                {t('actions.cancel')}
              </Button>
            ) : null}
          </div>
        </form>
      )}
    </div>
  )
}
