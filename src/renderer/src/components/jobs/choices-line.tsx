import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { JobTranslationSummary } from '@shared/ipc-contract'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useModels } from '@renderer/data/models'
import { useSettings } from '@renderer/data/settings'
import { languageName } from '@renderer/lib/languages'
import { presetLabel } from '@renderer/lib/preset-labels'

/**
 * Model, preset and languages of the job under review, in one line. The model can be changed here
 * (favorites only), which re-estimates the cost.
 */
export function ChoicesLine({
  setup,
  onModel,
  disabled
}: {
  setup: JobTranslationSummary
  onModel: (model: string) => void
  disabled?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const catalog = useModels().data?.models
  const favorites = useSettings().data?.['models.favorites'] ?? []
  // The job's model stays on the list even after it stops being a favorite.
  const models =
    setup.model && !favorites.includes(setup.model) ? [setup.model, ...favorites] : favorites
  const nameOf = (id: string): string => catalog?.find((m) => m.id === id)?.name ?? id
  const code = (tag: string): React.JSX.Element => (
    <abbr title={languageName(tag, i18n.language)} className="no-underline">
      {tag.toUpperCase()}
    </abbr>
  )
  const separator = (
    <span aria-hidden className="text-muted-foreground">
      ·
    </span>
  )

  return (
    <div
      role="group"
      aria-label={t('jobs.setup.title')}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
    >
      <Select value={setup.model ?? ''} onValueChange={onModel} disabled={disabled}>
        <SelectTrigger
          aria-label={t('jobs.setup.model')}
          className="h-8 w-auto max-w-full sm:max-w-72"
        >
          <SelectValue placeholder={t('jobs.setup.notRecorded')} />
        </SelectTrigger>
        <SelectContent>
          {models.map((id) => (
            <SelectItem key={id} value={id}>
              {nameOf(id)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {separator}
      <span>
        {setup.preset
          ? presetLabel({ ...setup.preset, builtin: setup.preset.id.startsWith('builtin:') }, t)
          : t('jobs.setup.notRecorded')}
      </span>
      {separator}
      <span className="data">
        {setup.sourceLang ? (
          code(setup.sourceLang)
        ) : (
          <abbr title={t('jobs.setup.autoSource')} className="no-underline">
            {t('preflight.autoSource')}
          </abbr>
        )}
        {' → '}
        {setup.targetLang ? code(setup.targetLang) : t('jobs.setup.notRecorded')}
      </span>
      <Link
        to="/models"
        className="ml-auto text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {t('preflight.manageModels')}
      </Link>
    </div>
  )
}
