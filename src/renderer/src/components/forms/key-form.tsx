import { useState, type FormEvent } from 'react'
import { CheckCircle2, KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Field } from '@renderer/components/ui/field'
import { Input } from '@renderer/components/ui/input'
import { NoKeyringWarning } from '@renderer/components/forms/no-keyring-warning'
import { errorMessage } from '@renderer/i18n/error-message'
import { cn } from '@renderer/lib/utils'

/**
 * Write-only secret: the saved key never comes back, so the form shows "saved" and offers to
 * replace or remove it. Used for the OpenRouter and TMDB keys (onboarding and Settings).
 */
export function KeyForm({
  label,
  present,
  noKeyring = false,
  placeholder,
  onSave,
  onRemove,
  saving,
  error,
  guide,
  primary = false,
  savedTone = 'muted'
}: {
  label: string
  present: boolean
  noKeyring?: boolean
  placeholder?: string
  /** Resolves when saved (the form clears); rejects with the error shown under the field. */
  onSave: (key: string) => Promise<unknown>
  onRemove?: () => void
  saving: boolean
  error: unknown
  guide?: React.ReactNode
  /** Filled save button: only when saving this key is the screen's primary action. */
  primary?: boolean
  /** `success` paints the saved check green: where saving the key is the action the screen asks for. */
  savedTone?: 'muted' | 'success'
}): React.JSX.Element {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  const showInput = !present || editing

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    const key = value.trim()
    if (!key) return
    onSave(key).then(
      () => {
        setValue('')
        setEditing(false)
      },
      () => undefined
    )
  }

  return (
    <div className="grid gap-3">
      {present && !editing ? (
        <div className="flex flex-wrap items-center gap-3 border-y py-2">
          <CheckCircle2
            aria-hidden
            className={cn(
              'size-4',
              savedTone === 'success' ? 'text-success' : 'text-muted-foreground'
            )}
          />
          <span className="text-sm">{t('keyForm.saved')}</span>
          <span className="ml-auto flex gap-1">
            <Button size="sm" onClick={() => setEditing(true)}>
              {t('keyForm.replace')}
            </Button>
            {onRemove ? (
              <Button size="sm" variant="destructive" onClick={onRemove}>
                {t('keyForm.remove')}
              </Button>
            ) : null}
          </span>
        </div>
      ) : null}
      {showInput ? (
        <form onSubmit={submit} className="grid gap-2">
          <Field label={label} error={error ? errorMessage(error) : undefined}>
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              variant={primary ? 'default' : 'outline'}
              disabled={saving || !value.trim()}
            >
              <KeyRound />
              {saving ? t('keyForm.checking') : t('keyForm.save')}
            </Button>
            {editing ? (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t('actions.cancel')}
              </Button>
            ) : null}
            <span className="ml-auto">{guide}</span>
          </div>
        </form>
      ) : null}
      {present && noKeyring ? <NoKeyringWarning>{t('keyForm.noKeyring')}</NoKeyringWarning> : null}
    </div>
  )
}
