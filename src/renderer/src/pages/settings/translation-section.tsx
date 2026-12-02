import { ArrowUp, Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { LanguagePicker } from '@renderer/components/pickers/language-picker'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useListWithDefault, useSetting } from '@renderer/data/preferences'
import { usePresets } from '@renderer/data/presets'
import { languageName, TARGET_LANGUAGES } from '@renderer/lib/languages'
import { presetLabel } from '@renderer/lib/preset-labels'
import { CacheSection } from './cache-section'
import { NumberSetting, SettingRow } from './setting-row'

/** Languages, the default preset, the cost confirmation and the cache: everything about translating. */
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
              <SelectTrigger className="w-56" aria-label={t('settings.translation.defaultPreset')}>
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
    </div>
  )
}

/** Languages the person translates into: the same list the pickers offer, with a default. */
function TargetLangs(): React.JSX.Element {
  const { t } = useTranslation()
  const langs = useListWithDefault(
    'translation.targetLangs',
    'translation.defaultTargetLang',
    t('settings.translation.keepOne')
  )
  return (
    <div className="grid gap-2 py-3">
      <div className="grid gap-0.5">
        <span className="text-sm font-medium">{t('settings.translation.targetLangs')}</span>
        <p className="max-w-[60ch] text-xs text-muted-foreground">
          {t('settings.translation.targetLangsHint')}
        </p>
      </div>
      <LanguagePicker value={langs.value} onChange={langs.onChange} disabled={!langs.ready} />
    </div>
  )
}

/** Ordered list: the first match wins when a track is picked automatically. */
function SourceLangs(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [langs = [], setLangs] = useSetting('tracks.preferredSourceLangs')
  const name = (tag: string): string => languageName(tag, i18n.language)
  const available = TARGET_LANGUAGES.filter((l) => !langs.includes(l))
  return (
    <SettingRow label={t('settings.translation.sourceLangs')} help={t('help.sourceLangs')}>
      {/* An ordered list: position matters (first match wins), so it reads as a ranking. */}
      <div className="grid w-64 gap-2">
        <ol className="grid divide-y border-y">
          {langs.map((tag, i) => (
            <li key={tag} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
              <span className="w-4 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{name(tag)}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                disabled={i === 0}
                aria-label={t('settings.translation.up', { name: name(tag) })}
                onClick={() =>
                  setLangs([...langs.slice(0, i - 1), tag, langs[i - 1], ...langs.slice(i + 1)])
                }
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                disabled={langs.length <= 1}
                aria-label={t('settings.translation.remove', { name: name(tag) })}
                onClick={() => setLangs(langs.filter((l) => l !== tag))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ol>
        <Select value="" onValueChange={(v) => setLangs([...langs, v])}>
          <SelectTrigger aria-label={t('settings.translation.add')}>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Plus className="size-4" />
              {t('settings.translation.add')}
            </span>
          </SelectTrigger>
          <SelectContent>
            {available.map((tag) => (
              <SelectItem key={tag} value={tag}>
                {name(tag)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </SettingRow>
  )
}
