import { languageName } from '../llm/prompt-builder'

/** Nome da faixa que o BakaSub grava no MKV para um idioma (`Portuguese (Brazil) (BakaSub)`). */
export const bakasubTrackName = (lang: string): string => `${languageName(lang)} (BakaSub)`
