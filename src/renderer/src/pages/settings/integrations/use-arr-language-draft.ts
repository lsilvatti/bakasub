import { useState } from 'react'
import type { IntegrationState } from '@shared/ipc-contract'
import type { IntegrationPatch } from '@renderer/data/integrations'
import {
  sameTagRules,
  validateTagRuleRows,
  type ArrTagRuleDraft,
  type TagRuleRowError
} from './validation'

export interface ArrLanguageDraftState {
  shownDefaultLang: string | null
  defaultLangInvalid: boolean
  shownTagEnabled: boolean
  shownTagRules: ArrTagRuleDraft[]
  rowErrors: (TagRuleRowError | null)[]
  showValidation: boolean
  dirty: boolean
  setDefaultLang: (lang: string | null) => void
  setTagEnabled: (enabled: boolean) => void
  addRule: () => void
  changeRule: (index: number, patch: Partial<ArrTagRuleDraft>) => void
  removeRule: (index: number) => void
  buildPatch: () => IntegrationPatch | null
  onAfterSave: (patch: IntegrationPatch) => void
  discard: () => void
}

/** Manages draft state and validation for Sonarr/Radarr target language and tag override rules. */
export function useArrLanguageDraft({
  data,
  favoriteLangs,
  settingsLoaded
}: {
  data: IntegrationState | undefined
  favoriteLangs: readonly string[]
  settingsLoaded: boolean
}): ArrLanguageDraftState {
  const [draftDefaultLang, setDraftDefaultLangState] = useState<string | null | undefined>(
    undefined
  )
  const [draftTagEnabled, setDraftTagEnabledState] = useState<boolean | undefined>(undefined)
  const [draftTagRules, setDraftTagRules] = useState<ArrTagRuleDraft[] | null>(null)
  const [showValidation, setShowValidation] = useState(false)

  const savedDefaultLang = data?.defaultTargetLang ?? null
  const shownDefaultLang = draftDefaultLang !== undefined ? draftDefaultLang : savedDefaultLang
  const defaultLangDirty =
    data !== undefined && draftDefaultLang !== undefined && draftDefaultLang !== savedDefaultLang
  const defaultLangInvalid =
    shownDefaultLang !== null && settingsLoaded && !favoriteLangs.includes(shownDefaultLang)

  const savedTagEnabled = Boolean(data?.tagTargetLangsEnabled)
  const shownTagEnabled = draftTagEnabled !== undefined ? draftTagEnabled : savedTagEnabled
  const tagEnabledDirty =
    data !== undefined && draftTagEnabled !== undefined && draftTagEnabled !== savedTagEnabled

  const savedTagRules = data?.tagTargetLangs ?? []
  const shownTagRules: ArrTagRuleDraft[] =
    draftTagRules ??
    savedTagRules.map((rule) => ({
      tagId: rule.tagId,
      tagLabel: rule.tagLabel ?? '',
      targetLang: rule.targetLang
    }))

  const validationFavorites = settingsLoaded
    ? favoriteLangs
    : [...new Set([...favoriteLangs, ...shownTagRules.map((r) => r.targetLang).filter(Boolean)])]
  const rulesCheck = validateTagRuleRows(shownTagRules, validationFavorites)
  const tagRulesDirty =
    data !== undefined && draftTagRules !== null && !sameTagRules(rulesCheck.savable, savedTagRules)

  const dirty = defaultLangDirty || tagEnabledDirty || tagRulesDirty

  const buildPatch = (): IntegrationPatch | null => {
    const invalidDefault = defaultLangDirty && defaultLangInvalid
    const shouldValidateRules =
      (tagRulesDirty || (tagEnabledDirty && shownTagEnabled)) && !rulesCheck.valid
    if (invalidDefault || shouldValidateRules) {
      setShowValidation(true)
      return null
    }
    const patch: IntegrationPatch = {}
    if (defaultLangDirty) patch.defaultTargetLang = shownDefaultLang
    if (tagEnabledDirty) patch.tagTargetLangsEnabled = shownTagEnabled
    if (tagRulesDirty) patch.tagTargetLangs = rulesCheck.savable
    return patch
  }

  const onAfterSave = (patch: IntegrationPatch): void => {
    if ('defaultTargetLang' in patch) setDraftDefaultLangState(undefined)
    if ('tagTargetLangsEnabled' in patch) setDraftTagEnabledState(undefined)
    if ('tagTargetLangs' in patch) setDraftTagRules(null)
    setShowValidation(false)
  }

  const discard = (): void => {
    setDraftDefaultLangState(undefined)
    setDraftTagEnabledState(undefined)
    setDraftTagRules(null)
    setShowValidation(false)
  }

  return {
    shownDefaultLang,
    defaultLangInvalid,
    shownTagEnabled,
    shownTagRules,
    rowErrors: rulesCheck.rowErrors.map((err) =>
      err === 'notFavorite' || showValidation ? err : null
    ),
    showValidation,
    dirty,
    setDefaultLang: (lang) => {
      setShowValidation(false)
      setDraftDefaultLangState(lang)
    },
    setTagEnabled: (enabled) => {
      setShowValidation(false)
      setDraftTagEnabledState(enabled)
    },
    addRule: () => {
      setShowValidation(false)
      setDraftTagRules([...shownTagRules, { tagId: null, tagLabel: '', targetLang: '' }])
    },
    changeRule: (index, patch) => {
      setShowValidation(false)
      setDraftTagRules(
        shownTagRules.map((row, idx) => (idx === index ? { ...row, ...patch } : row))
      )
    },
    removeRule: (index) => {
      setShowValidation(false)
      setDraftTagRules(shownTagRules.filter((_, idx) => idx !== index))
    },
    buildPatch,
    onAfterSave,
    discard
  }
}
