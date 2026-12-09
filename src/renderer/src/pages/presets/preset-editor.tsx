import { useState } from 'react'
import { Copy, Languages, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Preset } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { Button } from '@renderer/components/ui/button'
import { DecimalInput } from '@renderer/components/ui/decimal-input'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'
import { Field } from '@renderer/components/ui/field'
import { Input, Textarea } from '@renderer/components/ui/input'
import { useDeletePreset, useDuplicatePreset, useSavePreset } from '@renderer/data/presets'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatDecimal, parseDecimal } from '@renderer/lib/format'
import { copyName, presetLabel } from '@renderer/lib/preset-labels'
import { ExportButton } from './export-button'
import { FidelityControl } from './fidelity-control'
import { GlossaryEditor } from './glossary-editor'
import { PresetSummary } from './preset-summary'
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
import { NEW_PRESET, usePresetDrafts } from './preset-drafts'

/**
 * Edit a custom preset (or create one when `preset` is null); a built-in is a read-only summary
 * with "Duplicate to edit". Unsaved edits live in `usePresetDrafts`, so they survive switching
 * presets or screens until saved, discarded or deleted.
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
  const initial = preset
    ? draftOf(preset, i18n.language)
    : {
        ...emptyDraft,
        temperature: formatDecimal(parseDecimal(emptyDraft.temperature), i18n.language),
        mediaType: t('mediaTypes.series')
      }
  const draftKey = preset?.id ?? NEW_PRESET
  const { drafts, put } = usePresetDrafts()
  const draft = drafts[draftKey] ?? initial
  // Back to the saved values = no draft, so the list marker goes away too.
  const setDraft = (next: PresetDraft): void =>
    put(draftKey, JSON.stringify(next) === JSON.stringify(initial) ? null : next)
  const dirty = draftKey in drafts
  const [touched, setTouched] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const save = useSavePreset()
  const duplicate = useDuplicatePreset()
  const remove = useDeletePreset()
  const errors = validateDraft(draft)
  const show = (k: 'name' | 'mediaType' | 'temperature' | 'prompt'): string | undefined => {
    const code = touched ? errors[k] : undefined
    return code ? t(`presets.error.${code}`) : undefined
  }
  const set = (patch: Partial<PresetDraft>): void => setDraft({ ...draft, ...patch })
  const fail = (err: unknown): void => void toast.error(errorMessage(err))

  const duplicateIt = (): void => {
    if (!preset) return
    duplicate.mutate(
      { id: preset.id, name: copyName(label, takenNames, t) },
      { onSuccess: onSaved, onError: fail }
    )
  }

  const submit = (): void => {
    setTouched(true)
    if (!isValid(errors)) return
    save.mutate(
      { id: preset?.id ?? null, input: toInput(draft) },
      {
        onSuccess: (p) => {
          put(draftKey, null)
          toast.success(t('presets.saved'))
          onSaved(p)
        },
        onError: fail
      }
    )
  }

  if (preset?.builtin) {
    return <PresetSummary preset={preset} pending={duplicate.isPending} onDuplicate={duplicateIt} />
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
        {copiedFromName ? (
          <span className="text-xs text-muted-foreground">
            {t('presets.copiedFrom', { name: copiedFromName })}
          </span>
        ) : null}
        {preset ? (
          <span className="ml-auto flex flex-wrap gap-1">
            <ExportButton id={preset.id} />
            <Button type="button" size="sm" disabled={duplicate.isPending} onClick={duplicateIt}>
              <Copy aria-hidden />
              {t('presets.duplicate')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 aria-hidden />
              {t('presets.delete')}
            </Button>
          </span>
        ) : null}
      </header>

      {/* items-start: an error under one field must not stretch or shift the others. */}
      <div className="grid items-start gap-4 sm:grid-cols-[2fr_1fr]">
        <Field label={t('presets.field.name')} error={show('name')}>
          <Input
            value={draft.name}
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
            list="media-type-suggestions"
            maxLength={PRESET_LIMITS.mediaType}
            onChange={(e) => set({ mediaType: e.target.value })}
          />
        </Field>
      </div>
      <datalist id="media-type-suggestions">
        {MEDIA_TYPE_SUGGESTIONS.map((m) => (
          <option key={m} value={t(`mediaTypes.${m}`)} />
        ))}
      </datalist>

      <div className="grid gap-2">
        <Field
          label={t('presets.field.temperature')}
          error={show('temperature')}
          help={t('help.fidelity')}
        >
          <FidelityControl
            value={draft.temperature}
            onChange={(temperature) => set({ temperature })}
          />
        </Field>
        <Disclosure
          className="text-sm"
          summaryClassName="text-xs text-muted-foreground hover:text-foreground"
          open={Boolean(errors.temperature && touched)}
          summary={t('presets.advanced')}
        >
          <div className="mt-2 max-w-40">
            <Field label={t('presets.exactTemperature')} help={t('help.temperature')}>
              <DecimalInput
                min={0}
                max={2}
                step={0.05}
                value={draft.temperature}
                onValueChange={(temperature) => set({ temperature })}
              />
            </Field>
          </div>
        </Disclosure>
      </div>

      <Field
        label={t('presets.field.prompt')}
        help={t('help.prompt')}
        hint={t('presets.field.promptHint', {
          used: draft.prompt.length,
          max: PRESET_LIMITS.prompt
        })}
        error={show('prompt')}
      >
        <Textarea rows={6} value={draft.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      </Field>
      {/* Informational only: English instructions are recommended, never enforced. */}
      <p className="-mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Languages aria-hidden className="mt-px size-3.5 shrink-0" />
        <span>{t('presets.field.promptLanguageTip')}</span>
      </p>

      <GlossaryEditor
        rows={draft.glossary}
        errors={touched ? errors.glossary : undefined}
        readOnly={false}
        onChange={(glossary) => set({ glossary })}
      />

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {dirty ? (
          <span className="mr-auto text-xs text-warning">{t('presets.unsaved')}</span>
        ) : null}
        {dirty ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              put(draftKey, null)
              setTouched(false)
            }}
          >
            {t('presets.discard')}
          </Button>
        ) : null}
        <Button type="submit" variant="default" disabled={save.isPending || (!dirty && !!preset)}>
          {t('presets.save')}
        </Button>
      </div>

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
                    put(draftKey, null)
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
