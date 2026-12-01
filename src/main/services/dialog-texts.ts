import type { ConsentLanguage } from './sidecar-consent-text'

/** Text the Main puts in the native file dialogs. */
const TEXT = {
  en: {
    exportLogs: 'Export logs',
    presetFiles: 'BakaSub presets',
    subtitleFiles: 'Subtitles',
    videoFiles: 'Video (MKV, MP4)',
    videoAndSubtitleFiles: 'Video and subtitles'
  },
  'pt-BR': {
    exportLogs: 'Exportar logs',
    presetFiles: 'Presets do BakaSub',
    subtitleFiles: 'Legendas',
    videoFiles: 'Vídeo (MKV, MP4)',
    videoAndSubtitleFiles: 'Vídeos e legendas'
  }
} as const satisfies Record<ConsentLanguage, Record<string, string>>

export const dialogText = (lang: ConsentLanguage): (typeof TEXT)[ConsentLanguage] => TEXT[lang]
