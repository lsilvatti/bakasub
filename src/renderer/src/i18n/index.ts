import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { common } from './locales/en/common'
import { errors } from './locales/en/errors'
import { common as ptCommon } from './locales/pt-BR/common'
import { errors as ptErrors } from './locales/pt-BR/errors'

/**
 * English is the source language. A new language is one more folder under `locales/` with the
 * same shape (the `en` objects are the type for every other locale).
 */
export const resources = {
  en: { common, errors },
  'pt-BR': { common: ptCommon, errors: ptErrors }
} as const
export const defaultNS = 'common'

export const i18n = i18next.createInstance()
void i18n.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  defaultNS,
  ns: ['common', 'errors'],
  interpolation: { escapeValue: false }, // React already escapes.
  initAsync: false
})

// CLDR puts 0 in the "one" category for Portuguese ("0 arquivo"). The interface uses the
// singular for exactly 1 in every language, so 0 takes the same form as 2.
const plurals = i18n.services.pluralResolver
const getSuffix = plurals.getSuffix.bind(plurals)
plurals.getSuffix = (code, count, options) => getSuffix(code, count === 0 ? 2 : count, options)
