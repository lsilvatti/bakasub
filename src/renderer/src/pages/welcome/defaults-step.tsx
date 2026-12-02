import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { LanguagePicker } from '@renderer/components/pickers/language-picker'
import { EpisodeCost, ModelPicker } from '@renderer/components/pickers/model-picker'
import { Button } from '@renderer/components/ui/button'
import { isFreeModel, useModels } from '@renderer/data/models'
import { useListWithDefault } from '@renderer/data/preferences'
import { errorMessage } from '@renderer/i18n/error-message'
import { languageName } from '@renderer/lib/languages'
import type { WelcomeDefaults } from './use-defaults'

/** One default: what it is, the value in use, and the way to change it. */
function DefaultRow({
  label,
  value,
  detail,
  open,
  onToggle,
  children
}: {
  label: string
  value: ReactNode
  detail?: ReactNode
  open: boolean
  onToggle: () => void
  children: ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid gap-3 py-3">
      <div className="flex items-center gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-xs text-muted-foreground">{label}</span>
          <span className="font-medium break-words">{value}</span>
          {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
        </div>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={onToggle}>
          {t('welcome.defaults.change')}
        </Button>
      </div>
      {open ? children : null}
    </div>
  )
}

/**
 * The second screen: the model and the target language already chosen, each with a way to change
 * it. A picker only opens after the proposal is saved, so what it shows is what is in use.
 */
export function DefaultsStep({ defaults }: { defaults: WelcomeDefaults }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const models = useModels()
  const modelList = useListWithDefault('models.favorites', 'translation.defaultModel')
  const langList = useListWithDefault('translation.targetLangs', 'translation.defaultTargetLang')
  // Without a proposal (catalog unavailable) the person has to choose: the picker is open.
  const [modelOpen, setModelOpen] = useState(false)
  const [langOpen, setLangOpen] = useState(false)
  const model = models.data?.models.find((m) => m.id === defaults.model)

  const toggle = (open: boolean, set: (v: boolean) => void): void => {
    if (open) return set(false)
    defaults.save().then(
      () => set(true),
      (err) => toast.error(errorMessage(err))
    )
  }

  return (
    <div className="grid gap-1 divide-y">
      <DefaultRow
        label={t('welcome.defaults.model')}
        value={model?.name ?? defaults.model ?? t('welcome.defaults.none')}
        detail={
          model ? (
            <span className="flex flex-wrap gap-x-3">
              <EpisodeCost model={model} free={isFreeModel(model)} />
            </span>
          ) : null
        }
        open={modelOpen || !defaults.model}
        onToggle={() => toggle(modelOpen, setModelOpen)}
      >
        <div className="grid gap-2">
          <div className="justify-self-end">
            <GuideDialog id="choosing-models" label={t('guides.choosing-models')} />
          </div>
          <ModelPicker
            value={modelList.value}
            onChange={modelList.onChange}
            disabled={!modelList.ready}
          />
          {!defaults.model ? (
            <p className="text-xs text-muted-foreground">{t('welcome.defaults.needModel')}</p>
          ) : null}
        </div>
      </DefaultRow>
      <DefaultRow
        label={t('welcome.defaults.language')}
        value={
          defaults.language
            ? languageName(defaults.language, i18n.language)
            : t('welcome.defaults.none')
        }
        open={langOpen || !defaults.language}
        onToggle={() => toggle(langOpen, setLangOpen)}
      >
        <div className="grid gap-2">
          <LanguagePicker
            value={langList.value}
            onChange={langList.onChange}
            disabled={!langList.ready}
          />
          {!defaults.language ? (
            <p className="text-xs text-muted-foreground">{t('welcome.defaults.needLanguage')}</p>
          ) : null}
        </div>
      </DefaultRow>
    </div>
  )
}
