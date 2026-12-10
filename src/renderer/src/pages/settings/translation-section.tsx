import { useTranslation } from 'react-i18next'
import { LanguageList } from '@renderer/components/pickers/language-list'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useListWithDefault, useSetting } from '@renderer/data/preferences'
import { usePresets } from '@renderer/data/presets'
import { makeDefault, toggleItem } from '@renderer/lib/favorites'
import { presetLabel } from '@renderer/lib/preset-labels'
import { CacheSection } from './cache-section'
import { HistorySection } from './history-section'
import { NumberSetting, SettingRow } from './setting-row'

/** Languages, the default preset, the cost confirmation, the cache and the job history: everything about translating. */
export function TranslationSection(): React.JSX.Element {
  const { t } = useTranslation()
  const [preset, setPreset] = useSetting('translation.defaultPresetId')
  const [autoConfirm, setAutoConfirm] = useSetting('preflight.autoConfirmBelowUsd')
  const presets = usePresets().data ?? []

  return (
    <div className="grid gap-6">
      <section aria-labelledby="languages-title" className="grid gap-3">
        <div className="grid gap-1">
          <h3 id="languages-title" className="text-sm font-semibold">
            {t('settings.translation.languages')}
          </h3>
          <p className="max-w-[65ch] text-xs text-muted-foreground">
            {t('settings.translation.languagesBody')}
          </p>
        </div>
        <div className="divide-y">
          <SourceLangs />
          <TargetLangs />
        </div>
      </section>

      <section aria-labelledby="defaults-title" className="grid gap-1">
        <h3 id="defaults-title" className="text-sm font-semibold">
          {t('settings.translation.defaults')}
        </h3>
        <div className="divide-y">
          <SettingRow
            label={t('settings.translation.defaultPreset')}
            description={t('settings.translation.defaultPresetHint')}
          >
            <Select value={preset ?? ''} onValueChange={setPreset}>
              <SelectTrigger
                className="w-full sm:w-56"
                aria-label={t('settings.translation.defaultPreset')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {presets.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {presetLabel(p, t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <NumberSetting
            label={t('settings.translation.autoConfirm')}
            description={t('settings.translation.autoConfirmHint')}
            help={t('help.autoConfirm')}
            value={autoConfirm}
            min={0}
            max={1000}
            step={0.01}
            unit="US$"
            onSave={(v) => v !== null && setAutoConfirm(v)}
          />
        </div>
      </section>

      <section aria-labelledby="cache-title" className="grid gap-3 border-t pt-4">
        <h3 id="cache-title" className="text-sm font-semibold">
          {t('settings.translation.cache')}
        </h3>
        <CacheSection />
      </section>

      <section aria-labelledby="history-title" className="grid gap-3 border-t pt-4">
        <h3 id="history-title" className="text-sm font-semibold">
          {t('settings.translation.history')}
        </h3>
        <HistorySection />
      </section>
    </div>
  )
}

/** Languages the person translates into: the list the pickers offer, one of them the default. */
function TargetLangs(): React.JSX.Element {
  const { t } = useTranslation()
  const langs = useListWithDefault(
    'translation.targetLangs',
    'translation.defaultTargetLang',
    t('settings.translation.keepOne')
  )
  return (
    <SettingRow
      label={t('settings.translation.targetLangs')}
      description={t('settings.translation.targetLangsHint')}
      align="start"
    >
      <LanguageList
        tags={langs.value.list}
        defaultTag={langs.value.default}
        disabled={!langs.ready}
        onAdd={(tag) => langs.onChange(toggleItem(langs.value, tag))}
        onRemove={(tag) => langs.onChange(toggleItem(langs.value, tag))}
        onMakeDefault={(tag) => langs.onChange(makeDefault(langs.value, tag))}
      />
    </SettingRow>
  )
}

/** Ordered list: the first match wins when a track is picked automatically. */
function SourceLangs(): React.JSX.Element {
  const { t } = useTranslation()
  const [langs = [], setLangs] = useSetting('tracks.preferredSourceLangs')
  return (
    <SettingRow
      label={t('settings.translation.sourceLangs')}
      help={t('help.sourceLangs')}
      align="start"
    >
      <LanguageList
        tags={langs}
        onAdd={(tag) => setLangs([...langs, tag])}
        onRemove={(tag) => setLangs(langs.filter((l) => l !== tag))}
        onMoveUp={(i) =>
          setLangs([...langs.slice(0, i - 1), langs[i], langs[i - 1], ...langs.slice(i + 1)])
        }
      />
    </SettingRow>
  )
}
