import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Preset } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { fidelityLabel } from '@renderer/lib/fidelity'
import { mediaTypeLabel, presetLabel } from '@renderer/lib/preset-labels'
import { ExportButton } from './export-button'
import { isWebApp } from '@renderer/lib/runtime'

/** A built-in preset: a read-only summary. Editing starts from "Duplicate to edit". */
export function PresetSummary({
  preset,
  pending,
  onDuplicate
}: {
  preset: Preset
  pending: boolean
  onDuplicate: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{presetLabel(preset, t)}</h2>
        <Badge>{t('presets.builtin')}</Badge>
        <span className="ml-auto flex gap-1">
          {isWebApp() ? null : <ExportButton id={preset.id} />}
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={pending}
            onClick={onDuplicate}
          >
            <Copy aria-hidden />
            {t('presets.duplicateToEdit')}
          </Button>
        </span>
      </header>
      <p className="text-sm text-muted-foreground">{t('presets.readOnly')}</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">{t('presets.field.mediaType')}</dt>
        <dd>{mediaTypeLabel(preset.mediaType, t)}</dd>
        <dt className="text-muted-foreground">{t('presets.field.temperature')}</dt>
        <dd>{fidelityLabel(preset.temperature, t)}</dd>
        <dt className="text-muted-foreground">{t('presets.field.prompt')}</dt>
        <dd className="whitespace-pre-line">{preset.prompt || '—'}</dd>
        {preset.glossary.length ? (
          <>
            <dt className="text-muted-foreground">{t('presets.glossary.title')}</dt>
            <dd>
              <ul className="grid gap-0.5">
                {preset.glossary.map((g, i) => (
                  <li key={i}>
                    <span className="data">{g.source}</span>
                    {g.target ? <span className="data"> → {g.target}</span> : null}
                    {g.rule ? <span className="text-muted-foreground"> ({g.rule})</span> : null}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>
    </div>
  )
}
