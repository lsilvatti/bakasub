import { useRef } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Preset } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { usePresets } from '@renderer/data/presets'
import { mediaTypeLabel, presetLabel } from '@renderer/lib/preset-labels'
import { usePageState } from '@renderer/lib/page-state'
import { cn } from '@renderer/lib/utils'
import { ImportDialog } from './import-dialog'
import { PresetEditor } from './preset-editor'
import { NEW_PRESET as NEW, usePresetDrafts } from './preset-drafts'

/** Marks a preset with unsaved changes; the text is for screen readers and the tooltip. */
function UnsavedMark(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span title={t('presets.unsaved')} className="inline-flex shrink-0 items-center">
      <span aria-hidden className="size-1.5 rounded-full bg-warning" />
      <span className="sr-only">, {t('presets.unsaved')}</span>
    </span>
  )
}

/**
 * Built-in and custom presets on the left, the selected one (or a new one) on the right.
 * Splits only at `lg`: from `md` the app sidebar already takes 232px, leaving the editor too narrow.
 */
export function PresetsPage(): React.JSX.Element {
  const { t } = useTranslation()
  const presets = usePresets().data ?? []
  // Page state: coming back from another screen reopens the preset (and its draft) left open.
  const [selected, setSelected] = usePageState<string | null>('presets.selected', null)
  const { drafts } = usePresetDrafts()
  const editorRef = useRef<HTMLElement>(null)
  const builtins = presets.filter((p) => p.builtin)
  const custom = presets.filter((p) => !p.builtin)
  const current =
    selected === NEW ? null : (presets.find((p) => p.id === selected) ?? builtins[0] ?? null)
  const editing = selected === NEW ? NEW : current?.id

  const selectPreset = (id: string): void => {
    setSelected(id)
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1023px)').matches) {
      requestAnimationFrame(() =>
        editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      )
    }
  }

  const item = (p: Preset): React.JSX.Element => {
    const label = presetLabel(p, t)
    // The type of a built-in is its name; a custom preset shows it only when it adds something.
    const type = p.builtin ? '' : mediaTypeLabel(p.mediaType, t)
    return (
      <li key={p.id} className="min-w-0">
        <button
          type="button"
          aria-current={editing === p.id ? 'true' : undefined}
          onClick={() => selectPreset(p.id)}
          className={cn(
            'flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm',
            editing === p.id ? 'bg-primary-soft/60 text-foreground' : 'hover:bg-accent'
          )}
        >
          <span className="min-w-0 truncate">{label}</span>
          {p.id in drafts ? <UnsavedMark /> : null}
          {type && type.toLowerCase() !== label.toLowerCase() ? (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{type}</span>
          ) : null}
        </button>
      </li>
    )
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-5 px-3 py-4 sm:px-6 sm:py-7">
      <div className="flex flex-wrap items-start gap-3">
        <div className="grid flex-1 gap-1">
          <h1 className="text-xl font-semibold tracking-tight">{t('pages.presets.title')}</h1>
          <p className="max-w-[65ch] text-sm text-muted-foreground">{t('presets.body')}</p>
        </div>
        <ImportDialog />
      </div>

      <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="grid min-w-0 content-start gap-4">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] lg:grid-cols-1">
            <div className="min-w-0 lg:hidden">
              <Select
                value={selected === NEW ? '' : (current?.id ?? '')}
                onValueChange={selectPreset}
              >
                <SelectTrigger aria-label={t('presets.select')}>
                  <SelectValue
                    placeholder={selected === NEW ? t('presets.new') : t('presets.select')}
                  />
                </SelectTrigger>
                <SelectContent>
                  {builtins.length ? (
                    <SelectGroup>
                      <SelectLabel>{t('presets.builtin')}</SelectLabel>
                      {builtins.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {presetLabel(p, t)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ) : null}
                  {custom.length ? (
                    <SelectGroup>
                      <SelectLabel>{t('presets.custom')}</SelectLabel>
                      {custom.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <span className="flex items-center gap-2">
                            {presetLabel(p, t)}
                            {p.id in drafts ? <UnsavedMark /> : null}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ) : null}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" onClick={() => selectPreset(NEW)}>
              <Plus aria-hidden />
              {t('presets.new')}
              {NEW in drafts ? <UnsavedMark /> : null}
            </Button>
          </div>
          <section className="hidden min-w-0 gap-1 lg:grid">
            <h2 className="px-2 text-xs text-muted-foreground">{t('presets.builtin')}</h2>
            <ul className="grid min-w-0 gap-0.5">{builtins.map(item)}</ul>
          </section>
          <section className="hidden min-w-0 gap-1 lg:grid">
            <h2 className="px-2 text-xs text-muted-foreground">{t('presets.custom')}</h2>
            {custom.length ? (
              <ul className="grid min-w-0 gap-0.5">{custom.map(item)}</ul>
            ) : (
              <p className="px-2 text-xs text-muted-foreground">{t('presets.noCustom')}</p>
            )}
          </section>
        </aside>
        <section ref={editorRef} className="min-w-0 rounded-md border bg-card/92 p-3.5 sm:p-5">
          {selected === NEW || current ? (
            <PresetEditor
              key={editing}
              preset={current}
              copiedFromName={(() => {
                const src = presets.find((p) => p.id === current?.copiedFrom)
                return src ? presetLabel(src, t) : undefined
              })()}
              takenNames={presets.map((p) => p.name)}
              onSaved={(p) => setSelected(p.id)}
              onDeleted={() => setSelected(null)}
            />
          ) : null}
        </section>
      </div>
    </div>
  )
}
