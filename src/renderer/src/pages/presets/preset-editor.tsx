import { useState } from 'react'
import { Copy, Languages, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Preset } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { DecimalInput } from '@renderer/components/ui/decimal-input'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'
import { Field } from '@renderer/components/ui/field'
import { Input, Textarea } from '@renderer/components/ui/input'
import { useDeletePreset, useDuplicatePreset, useSavePreset } from '@renderer/data/presets'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatDecimal, parseDecimal } from '@renderer/lib/format'
import { copyName, mediaTypeLabel, presetLabel } from '@renderer/lib/preset-labels'
import { GlossaryEditor } from './glossary-editor'
import {
  draftOf,
  emptyDraft,
  isValid,
  MEDIA_TYPE_SUGGESTIONS,
  PRESET_LIMITS,
  toInput,
  validateDraft,
  type PresetDraft
} from './preset-draft'

/**
 * Edit a custom preset (or create one when `preset` is null); built-ins are shown read-only
 * with "Duplicate". The parent remounts it per preset (`key`), so the draft starts fresh.
 */
export function PresetEditor({
  preset,
  copiedFromName,
  takenNames = [],
  onSaved,
  onDeleted
}: {
  preset: Preset | null
  copiedFromName?: string
  /** For the copy name ("Série (cópia 2)"). */
  takenNames?: readonly string[]
  onSaved: (p: Preset) => void
  onDeleted: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const label = preset ? presetLabel(preset, t) : ''
  // Built-ins are shown in the app language (read-only anyway).
  const initial = preset
    ? preset.builtin
      ? {
          ...draftOf(preset, i18n.language),
          name: label,
          mediaType: mediaTypeLabel(preset.mediaType, t)
        }
      : draftOf(preset, i18n.language)
    : {
        ...emptyDraft,
        temperature: formatDecimal(parseDecimal(emptyDraft.temperature), i18n.language),
        mediaType: t('mediaTypes.series')
      }
  const [draft, setDraft] = useState<PresetDraft>(initial)
  const [touched, setTouched] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const save = useSavePreset()
  const duplicate = useDuplicatePreset()
  const remove = useDeletePreset()
  const readOnly = !!preset?.builtin
  const errors = validateDraft(draft)
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const show = (k: 'name' | 'mediaType' | 'temperature' | 'prompt'): string | undefined => {
    const code = touched ? errors[k] : undefined
    return code ? t(`presets.error.${code}`) : undefined
  }
  const set = (patch: Partial<PresetDraft>): void => setDraft((d) => ({ ...d, ...patch }))
  const fail = (err: unknown): void => void toast.error(errorMessage(err))

  const submit = (): void => {
    setTouched(true)
    if (!isValid(errors)) return
    save.mutate(
      { id: preset?.id ?? null, input: toInput(draft) },
      {
        onSuccess: (p) => {
          toast.success(t('presets.saved'))
          onSaved(p)
        },
        onError: fail
      }
    )
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{preset ? label : t('presets.new')}</h2>
        {readOnly ? <Badge>{t('presets.builtin')}</Badge> : null}
        {copiedFromName ? (
          <span className="text-xs text-muted-foreground">
            {t('presets.copiedFrom', { name: copiedFromName })}
          </span>
        ) : null}
        <span className="ml-auto flex gap-1">
          {preset ? (
            <Button
              type="button"
              size="sm"
              // A built-in preset cannot be edited: copying it is the next step.
              variant={readOnly ? 'default' : 'outline'}
              disabled={duplicate.isPending}
              onClick={() =>
                duplicate.mutate(
                  { id: preset.id, name: copyName(label, takenNames, t) },
                  { onSuccess: onSaved, onError: fail }
                )
              }
            >
              <Copy aria-hidden />
              {t('presets.duplicate')}
            </Button>
          ) : null}
          {preset && !readOnly ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 aria-hidden />
              {t('presets.delete')}
            </Button>
          ) : null}
        </span>
      </header>
      {readOnly ? <p className="text-sm text-muted-foreground">{t('presets.readOnly')}</p> : null}

      {/* items-start: an error under one field must not stretch or shift the others. */}
      <div className="grid items-start gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <Field label={t('presets.field.name')} error={show('name')}>
          <Input
            value={draft.name}
            readOnly={readOnly}
            maxLength={PRESET_LIMITS.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field
          label={t('presets.field.mediaType')}
          error={show('mediaType')}
          help={t('help.mediaType')}
        >
          <Input
            value={draft.mediaType}
            readOnly={readOnly}
            list="media-type-suggestions"
            maxLength={PRESET_LIMITS.mediaType}
            onChange={(e) => set({ mediaType: e.target.value })}
          />
        </Field>
        <Field
          label={t('presets.field.temperature')}
          error={show('temperature')}
          help={t('help.temperature')}
        >
          <DecimalInput
            min={0}
            max={2}
            step={0.05}
            value={draft.temperature}
            readOnly={readOnly}
            onValueChange={(temperature) => set({ temperature })}
          />
        </Field>
      </div>
      <datalist id="media-type-suggestions">
        {MEDIA_TYPE_SUGGESTIONS.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      <Field
        label={t('presets.field.prompt')}
        help={t('help.prompt')}
        hint={t('presets.field.promptHint', {
          used: draft.prompt.length,
          max: PRESET_LIMITS.prompt
        })}
        error={show('prompt')}
      >
        <Textarea
          rows={6}
          value={draft.prompt}
          readOnly={readOnly}
          onChange={(e) => set({ prompt: e.target.value })}
        />
      </Field>
      {readOnly ? null : (
        // Informational only: English instructions are recommended, never enforced.
        <p className="-mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Languages aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>{t('presets.field.promptLanguageTip')}</span>
        </p>
      )}

      <GlossaryEditor
        rows={draft.glossary}
        errors={touched ? errors.glossary : undefined}
        readOnly={readOnly}
        onChange={(glossary) => set({ glossary })}
      />

      {readOnly ? null : (
        <div className="flex items-center justify-end gap-2 border-t pt-4">
          {dirty ? (
            <span className="mr-auto text-xs text-warning">{t('presets.unsaved')}</span>
          ) : null}
          {dirty && preset ? (
            <Button type="button" variant="ghost" onClick={() => setDraft(initial)}>
              {t('presets.discard')}
            </Button>
          ) : null}
          <Button type="submit" variant="default" disabled={save.isPending || (!dirty && !!preset)}>
            {t('presets.save')}
          </Button>
        </div>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          title={t('presets.deleteTitle', { name: label })}
          description={t('presets.deleteBody')}
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">{t('actions.cancel')}</Button>
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                preset &&
                remove.mutate(preset.id, {
                  onSuccess: () => {
                    setConfirmDelete(false)
                    onDeleted()
                  },
                  onError: (err) => {
                    setConfirmDelete(false)
                    fail(err)
                  }
                })
              }
            >
              {t('presets.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}
