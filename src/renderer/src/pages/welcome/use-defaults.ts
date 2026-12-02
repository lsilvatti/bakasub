import type { PublicSettings } from '@shared/ipc-contract'
import { useModels } from '@renderer/data/models'
import { useSettings, useUpdateSettings } from '@renderer/data/settings'
import { proposedLanguage, proposedModel } from '@renderer/lib/welcome-defaults'

export interface WelcomeDefaults {
  /** What translating would use now: the saved default, else the proposal. */
  model: string | null
  language: string | null
  /** Writes the proposals the person has not changed, so the shown values become the saved ones. */
  save: () => Promise<void>
  saving: boolean
}

/**
 * The first-run defaults. Nothing is written until the person confirms or opens a picker, so a
 * closed window leaves the setup unfinished instead of half-filled.
 */
export function useWelcomeDefaults(): WelcomeDefaults {
  const settings = useSettings().data
  const models = useModels()
  const update = useUpdateSettings()
  const model = settings?.['translation.defaultModel'] ?? proposedModel(models.data)
  // Derived on every render: changing the app language in the setup changes the proposal, until
  // the person picks a language (opening the picker saves the proposal as their choice).
  const language =
    settings?.['translation.defaultTargetLang'] ??
    (settings
      ? proposedLanguage(settings['ui.language'], settings['tracks.preferredSourceLangs'])
      : null)

  const save = async (): Promise<void> => {
    if (!settings) return
    const patch: Partial<PublicSettings> = {}
    if (!settings['translation.defaultModel'] && model) {
      patch['models.favorites'] = [...new Set([...settings['models.favorites'], model])]
      patch['translation.defaultModel'] = model
    }
    if (!settings['translation.defaultTargetLang'] && language) {
      patch['translation.targetLangs'] = [
        ...new Set([...settings['translation.targetLangs'], language])
      ]
      patch['translation.defaultTargetLang'] = language
    }
    if (Object.keys(patch).length > 0) await update.mutateAsync(patch)
  }
  return { model, language, save, saving: update.isPending }
}
