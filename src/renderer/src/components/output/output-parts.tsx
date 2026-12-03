import { FileText, FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FileName } from '@renderer/components/common/file-name'
import { cn } from '@renderer/lib/utils'

/** A fieldset of native radios: one option with a label and a one-line hint. */
export function RadioChoice<T extends string>({
  legend,
  name,
  value,
  options,
  onChange
}: {
  legend: string
  name: string
  value: T
  options: readonly { value: T; label: string; hint: string }[]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className="flex cursor-pointer items-start gap-2.5 rounded-md border bg-background/30 px-3 py-2 text-sm has-[:checked]:border-primary/60 has-[:checked]:bg-accent/40"
        >
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="mt-0.5 accent-(--primary)"
          />
          <span className="grid gap-0.5">
            <span className="font-medium">{o.label}</span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/**
 * Under "Keep the original subtitles" when it is off and the video is replaced in place: those
 * subtitles leave the file for good, so it is said where the choice is made.
 */
export function DropOriginalNote(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <p role="status" className="pl-6.5 text-xs text-warning">
      {t('translate.output.dropsOriginal')}
    </p>
  )
}

/**
 * File name(s) the job will write and where: always next to the source, replacing a file with the
 * same name. `example`: a batch shows the first file only.
 */
export function NamePreview({
  names,
  folder,
  example,
  warning,
  className,
  children
}: {
  names: readonly string[]
  folder: string
  example?: boolean
  warning?: string | null
  className?: string
  /** Shown under the path. */
  children?: React.ReactNode
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!names.length) return null
  return (
    <section
      aria-label={t('translate.output.previewLabel')}
      className={cn('grid min-w-0 gap-1.5 border-y py-2', className)}
    >
      <span className="text-xs text-muted-foreground">
        {example
          ? t('translate.output.previewExample')
          : t('translate.output.preview', { count: names.length })}
      </span>
      <ul className="grid min-w-0 gap-0.5">
        {names.map((n) => (
          <li key={n} className="flex min-w-0 items-center gap-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <FileName text={n} className="min-w-0 data" />
          </li>
        ))}
      </ul>
      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <FolderOpen className="size-3.5 shrink-0" />
        <FileName text={folder} className="min-w-0" />
      </span>
      <span className="text-xs text-muted-foreground">{t('translate.output.replaces')}</span>
      {children}
      {warning ? <span className="text-xs text-warning">{warning}</span> : null}
    </section>
  )
}
