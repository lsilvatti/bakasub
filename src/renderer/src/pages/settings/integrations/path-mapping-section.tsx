import type { FocusEvent, ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PathMapping } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/utils'
import type { MappingRowError } from './validation'

const MAX_PATH_MAPPINGS = 100

/**
 * Side-by-side folder comparison and prefix-mapping table shared by media-server integrations.
 */
export function PathMappingSection({
  title,
  description,
  disabled,
  localSubtitle,
  localContent,
  remoteTitle,
  remoteSubtitle,
  remoteContent,
  fromLabel,
  toLabel,
  fromPlaceholder,
  toPlaceholder,
  rows,
  rowErrors,
  saveError,
  onChangeRow,
  onCommit,
  onAddRow,
  onRemoveRow
}: {
  title: string
  description: string
  disabled: boolean
  localSubtitle: string
  localContent: ReactNode
  remoteTitle: string
  remoteSubtitle: string
  remoteContent: ReactNode
  fromLabel: string
  toLabel: string
  fromPlaceholder: string
  toPlaceholder: string
  rows: readonly PathMapping[]
  rowErrors: readonly (MappingRowError | null)[]
  saveError?: string | null
  onChangeRow: (index: number, patch: Partial<PathMapping>) => void
  onCommit: () => void
  onAddRow: () => void
  onRemoveRow: (index: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()

  const handleInputBlur = (idx: number, e: FocusEvent<HTMLInputElement>): void => {
    const movingToSiblingInput =
      e.relatedTarget instanceof Element &&
      e.relatedTarget.getAttribute('data-mapping-input') === String(idx)
    const row = rows[idx]
    const oneSideEmpty = row && (row.from.trim() === '' || row.to.trim() === '')
    // While tabbing between "from" and "to" on an unfinished row, skip only if the unfinished
    // side would trigger a premature "incomplete" error; still validate/commit invalid or full rows.
    if (movingToSiblingInput && oneSideEmpty && (row.from.trim() !== '' || row.to.trim() !== '')) {
      const otherSide = row.from.trim() || row.to.trim()
      if (
        otherSide.startsWith('/') ||
        /^[A-Za-z]:[\\/]/.test(otherSide) ||
        otherSide.startsWith('\\\\')
      ) {
        return
      }
    }
    if (movingToSiblingInput && row?.from.trim() === '' && row?.to.trim() === '') {
      return
    }
    onCommit()
  }

  return (
    <section className={cn('grid gap-3 border-t pt-4', disabled && 'opacity-50')}>
      <div className="grid gap-0.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="max-w-[65ch] text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>

      {/* Borderless muted comparison surface (ui-guidelines: no nested bordered boxes). */}
      <div className="grid gap-3 rounded-md bg-muted/55 px-3.5 py-3 sm:grid-cols-2 sm:gap-4">
        <div className="grid min-w-0 content-start gap-1.5">
          <span className="text-xs font-semibold text-foreground">
            {t('settings.integrations.mapping.inBakaSub')}
          </span>
          <span className="text-[11px] text-muted-foreground">{localSubtitle}</span>
          {localContent}
        </div>
        <div className="grid min-w-0 content-start gap-1.5 border-t pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
          <span className="text-xs font-semibold text-foreground">{remoteTitle}</span>
          <span className="text-[11px] text-muted-foreground">{remoteSubtitle}</span>
          {remoteContent}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {t('settings.integrations.mapping.empty')}
        </p>
      ) : (
        <div className="grid gap-2">
          <div className="hidden grid-cols-[1fr_1rem_1fr_2.125rem] gap-2 text-xs text-muted-foreground sm:grid">
            <span>{fromLabel}</span>
            <span />
            <span>{toLabel}</span>
            <span />
          </div>
          {rows.map((row, idx) => {
            const err = rowErrors[idx] ?? null
            return (
              <div
                key={idx}
                className="grid gap-1.5 border-b pb-2.5 last:border-b-0 last:pb-0 sm:border-b-0 sm:pb-0"
              >
                <div className="grid items-center gap-1.5 sm:grid-cols-[1fr_1rem_1fr_2.125rem] sm:gap-2">
                  <div className="grid gap-1">
                    <span className="text-[11px] text-muted-foreground sm:hidden">{fromLabel}</span>
                    <Input
                      type="text"
                      className="data text-[13px]"
                      spellCheck={false}
                      disabled={disabled}
                      value={row.from}
                      placeholder={idx === 0 ? fromPlaceholder : undefined}
                      data-mapping-input={idx}
                      aria-label={`${fromLabel} ${idx + 1}`}
                      aria-invalid={
                        err === 'invalidFrom' ||
                        err === 'duplicateFrom' ||
                        (err === 'incomplete' && !row.from.trim())
                          ? true
                          : undefined
                      }
                      onChange={(e) => onChangeRow(idx, { from: e.target.value })}
                      onBlur={(e) => handleInputBlur(idx, e)}
                      onKeyDown={(e) => e.key === 'Enter' && onCommit()}
                    />
                  </div>
                  <span
                    aria-hidden
                    className="hidden text-center text-[13px] text-muted-foreground sm:block"
                  >
                    →
                  </span>
                  <div className="grid gap-1">
                    <span className="text-[11px] text-muted-foreground sm:hidden">{toLabel}</span>
                    <Input
                      type="text"
                      className="data text-[13px]"
                      spellCheck={false}
                      disabled={disabled}
                      value={row.to}
                      placeholder={idx === 0 ? toPlaceholder : undefined}
                      data-mapping-input={idx}
                      aria-label={`${toLabel} ${idx + 1}`}
                      aria-invalid={
                        err === 'invalidTo' || (err === 'incomplete' && !row.to.trim())
                          ? true
                          : undefined
                      }
                      onChange={(e) => onChangeRow(idx, { to: e.target.value })}
                      onBlur={(e) => handleInputBlur(idx, e)}
                      onKeyDown={(e) => e.key === 'Enter' && onCommit()}
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={disabled}
                      aria-label={t('settings.integrations.mapping.removeAria', { n: idx + 1 })}
                      title={t('settings.integrations.mapping.removeAria', { n: idx + 1 })}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onRemoveRow(idx)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </div>
                {err ? (
                  <p role="alert" className="text-xs text-destructive">
                    {t(`settings.integrations.mapping.error.${err}`)}
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      {saveError ? (
        <p role="alert" className="text-xs text-destructive">
          {saveError}
        </p>
      ) : null}

      <div>
        <Button
          size="sm"
          disabled={disabled || rows.length >= MAX_PATH_MAPPINGS}
          onClick={onAddRow}
        >
          <Plus aria-hidden />
          {t('settings.integrations.mapping.add')}
        </Button>
      </div>
    </section>
  )
}
