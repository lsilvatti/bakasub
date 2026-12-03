/** Language of the text the Main shows itself (notifications, dialogs, boot failure). */
export type UiLanguage = 'en' | 'pt-BR'

/** `ui.language`, else the system locale (same rule as the renderer), else English. */
export function uiLanguage(setting: string | null, systemLocale: string): UiLanguage {
  if (setting === 'en' || setting === 'pt-BR') return setting
  return systemLocale.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en'
}
