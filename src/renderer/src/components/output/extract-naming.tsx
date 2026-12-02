import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ExtractNaming } from '@shared/ipc-contract'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { NamePreview, OverwriteOption } from './output-parts'

/**
 * How extracted subtitles are named (player-compatible or with the track id, in a select), with a preview and
 * the overwrite choice. `ambiguous`: how many files have several tracks of one language.
 */
export function ExtractNamingChoice({
  naming,
  onNaming,
  overwrite,
  onOverwrite,
  names,
  folder,
  example,
  ambiguous
}: {
  naming: ExtractNaming
  onNaming: (n: ExtractNaming) => void
  overwrite: boolean
  onOverwrite: (v: boolean) => void
  names: readonly string[]
  folder: string
  example?: boolean
  ambiguous: number
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid gap-1.5">
        <span id="extract-naming-label" className="text-sm font-medium">
          {t('extractPage.naming.label')}
        </span>
        <Select value={naming} onValueChange={(v) => onNaming(v as ExtractNaming)}>
          <SelectTrigger aria-labelledby="extract-naming-label" className="sm:max-w-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(['player', 'track'] as const).map((n) => (
              <SelectItem key={n} value={n}>
                {t(`extractPage.naming.${n}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{t(`extractPage.naming.${naming}Hint`)}</p>
      </div>
      {naming === 'player' && ambiguous > 0 ? (
        <p role="status" className="flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {t('extractPage.naming.ambiguous', { count: ambiguous })}
        </p>
      ) : null}
      <NamePreview names={names} folder={folder} example={example} />
      <OverwriteOption value={overwrite} onChange={onOverwrite} />
    </div>
  )
}
