/**
 * Single source of truth for "onboarded" state (used by the renderer router and Main's auto-update gate):
 * translating requires at least an OpenRouter API key, a default model, and a default target language.
 */
export interface OnboardingFacts {
  apiKeyPresent: boolean
  defaultModel: string | null | undefined
  defaultTargetLang: string | null | undefined
}

export const isOnboarded = (f: OnboardingFacts): boolean =>
  f.apiKeyPresent && !!f.defaultModel && !!f.defaultTargetLang
