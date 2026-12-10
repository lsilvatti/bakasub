import { useTranslation } from 'react-i18next'
import { getGuide, type Guide, type GuideId } from './guides'

export function useGuide(id: GuideId): Guide {
  const { i18n } = useTranslation()
  // Use requested `language`, not `resolvedLanguage`: a guide may exist in a language the UI lacks.
  return getGuide(id, i18n.language)
}
