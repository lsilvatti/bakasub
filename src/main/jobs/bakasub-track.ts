import { languageName } from '../llm/prompt-builder'

/** Track name written by BakaSub into MKV containers for a language (e.g. `Portuguese (Brazil) (BakaSub)`). */
export const bakasubTrackName = (lang: string): string => `${languageName(lang)} (BakaSub)`
