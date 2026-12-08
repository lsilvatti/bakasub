import { useId } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ArrTag } from '@shared/ipc-contract'
import { Collapse } from '@renderer/components/common/collapse'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import type { ArrIntegrationId, useArrTags } from '@renderer/data/integrations'
import { errorMessage } from '@renderer/i18n/error-message'
import { languageName } from '@renderer/lib/languages'
import { cn } from '@renderer/lib/utils'
import { SettingRow } from '../setting-row'
import type { ArrLanguageDraftState } from './use-arr-language-draft'
import type { ArrTagRuleDraft, TagRuleRowError } from './validation'

const GLOBAL_DEFAULT_VALUE = '__global__'
const MAX_TAG_RULES = 100

/** Target language selector (favorites only) + tag-to-language override rules for Sonarr and Radarr. */
export function ArrLanguageSection({
  id,
  serviceName,
  disabled,
  isSaving,
  favoriteLangs,
  globalDefaultLang,
  settingsLoaded,
  canQueryTags,
  tagsQuery,
  suppressTagError,
  draft,
  onMutate
}: {
  id: ArrIntegrationId
  serviceName: string
  disabled: boolean
  isSaving: boolean
  favoriteLangs: readonly string[]
  globalDefaultLang: string | null
  settingsLoaded: boolean
  canQueryTags: boolean
  tagsQuery: ReturnType<typeof useArrTags>
  suppressTagError: boolean
  draft: ArrLanguageDraftState
  onMutate: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const defaultLangId = useId()
  const tagSwitchId = useId()

  const globalDefaultLabel = globalDefaultLang
    ? t('settings.integrations.arr.globalDefaultNamed', {
        lang: languageName(globalDefaultLang, i18n.language)
      })
    : t('settings.integrations.arr.globalDefault')

  const defaultLangHasStaleValue = Boolean(
    draft.shownDefaultLang && settingsLoaded && !favoriteLangs.includes(draft.shownDefaultLang)
  )

  const remoteTags: ArrTag[] = tagsQuery.data ?? []
  const remoteTagsById = new Map(remoteTags.map((tag) => [tag.id, tag]))

  return (
    <section className={cn('grid gap-3 border-t pt-4', disabled && 'opacity-50')}>
      <h3 className="text-sm font-semibold">{t('settings.integrations.arr.languagesTitle')}</h3>

      <div className="divide-y">
        <SettingRow
          htmlFor={defaultLangId}
          label={t('settings.integrations.arr.defaultTargetLang')}
          description={
            <>
              {t(`settings.integrations.${id}.defaultTargetLangHint`)}
              {settingsLoaded && favoriteLangs.length === 0 ? (
                <span className="mt-0.5 block text-muted-foreground">
                  {t('settings.integrations.arr.noFavoriteLangs')}
                </span>
              ) : null}
              {draft.defaultLangInvalid ? (
                <span role="alert" className="mt-0.5 block text-destructive">
                  {t('settings.integrations.arr.langNotFavoriteError')}
                </span>
              ) : null}
            </>
          }
        >
          <Select
            value={draft.shownDefaultLang ?? GLOBAL_DEFAULT_VALUE}
            disabled={disabled || isSaving}
            onValueChange={(value) => {
              onMutate()
              draft.setDefaultLang(value === GLOBAL_DEFAULT_VALUE ? null : value)
            }}
          >
            <SelectTrigger
              id={defaultLangId}
              className="w-full sm:w-56"
              aria-label={t('settings.integrations.arr.defaultTargetLang')}
              aria-invalid={draft.showValidation && draft.defaultLangInvalid ? true : undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={GLOBAL_DEFAULT_VALUE}>{globalDefaultLabel}</SelectItem>
              {favoriteLangs.map((tag) => (
                <SelectItem key={tag} value={tag}>
                  {languageName(tag, i18n.language)}
                </SelectItem>
              ))}
              {defaultLangHasStaleValue && draft.shownDefaultLang ? (
                <SelectItem value={draft.shownDefaultLang}>
                  {t('settings.integrations.arr.langNotFavoriteOption', {
                    lang: languageName(draft.shownDefaultLang, i18n.language)
                  })}
                </SelectItem>
              ) : null}
            </SelectContent>
          </Select>
        </SettingRow>

        <SettingRow
          htmlFor={tagSwitchId}
          label={t('settings.integrations.arr.overrideByTag')}
          description={t(`settings.integrations.${id}.overrideByTagHint`)}
        >
          <Switch
            id={tagSwitchId}
            checked={draft.shownTagEnabled}
            disabled={disabled || isSaving}
            onCheckedChange={(checked) => {
              onMutate()
              draft.setTagEnabled(checked)
            }}
          />
        </SettingRow>
      </div>

      <Collapse open={draft.shownTagEnabled} className="grid gap-3 pt-1">
        <ArrTagRulesBody
          id={id}
          serviceName={serviceName}
          disabled={disabled || isSaving}
          favoriteLangs={favoriteLangs}
          settingsLoaded={settingsLoaded}
          canQueryTags={canQueryTags}
          tagsQuery={tagsQuery}
          suppressTagError={suppressTagError}
          remoteTags={remoteTags}
          remoteTagsById={remoteTagsById}
          rows={draft.shownTagRules}
          rowErrors={draft.rowErrors}
          onAddRule={() => {
            onMutate()
            draft.addRule()
          }}
          onChangeRule={(index, patch) => {
            onMutate()
            draft.changeRule(index, patch)
          }}
          onRemoveRule={(index) => {
            onMutate()
            draft.removeRule(index)
          }}
        />
      </Collapse>
    </section>
  )
}

function ArrTagRulesBody({
  id,
  serviceName,
  disabled,
  favoriteLangs,
  settingsLoaded,
  canQueryTags,
  tagsQuery,
  suppressTagError,
  remoteTags,
  remoteTagsById,
  rows,
  rowErrors,
  onAddRule,
  onChangeRule,
  onRemoveRule
}: {
  id: ArrIntegrationId
  serviceName: string
  disabled: boolean
  favoriteLangs: readonly string[]
  settingsLoaded: boolean
  canQueryTags: boolean
  tagsQuery: ReturnType<typeof useArrTags>
  suppressTagError: boolean
  remoteTags: readonly ArrTag[]
  remoteTagsById: ReadonlyMap<number, ArrTag>
  rows: readonly ArrTagRuleDraft[]
  rowErrors: readonly (TagRuleRowError | null)[]
  onAddRule: () => void
  onChangeRule: (index: number, patch: Partial<ArrTagRuleDraft>) => void
  onRemoveRule: (index: number) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()

  if (rows.length === 0) {
    if (!canQueryTags) {
      return (
        <p className="text-xs text-muted-foreground">
          {t(`settings.integrations.${id}.testToListTags`)}
        </p>
      )
    }
    if (tagsQuery.isLoading) {
      return (
        <p className="text-xs text-muted-foreground">
          {t('settings.integrations.arr.loadingTags')}
        </p>
      )
    }
    if (tagsQuery.isError) {
      if (suppressTagError) {
        return (
          <p className="text-xs text-muted-foreground">
            {t(`settings.integrations.${id}.testToListTags`)}
          </p>
        )
      }
      return <p className="text-xs text-destructive">{errorMessage(tagsQuery.error)}</p>
    }
    if (remoteTags.length === 0) {
      return (
        <p className="text-xs text-muted-foreground">{t(`settings.integrations.${id}.noTags`)}</p>
      )
    }
  }

  return (
    <div className="grid gap-3">
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {t('settings.integrations.arr.tagRulesEmpty')}
        </p>
      ) : (
        <div className="grid gap-2">
          <div className="hidden grid-cols-[1fr_1rem_1fr_2.125rem] gap-2 text-xs text-muted-foreground sm:grid">
            <span>{t('settings.integrations.arr.tagColumn')}</span>
            <span />
            <span>{t('settings.integrations.arr.langColumn')}</span>
            <span />
          </div>
          {rows.map((row, idx) => {
            const err = rowErrors[idx] ?? null
            const liveTag = row.tagId !== null ? remoteTagsById.get(row.tagId) : undefined
            const hasMissingSavedTag = row.tagId !== null && !liveTag
            const savedTagLabel = row.tagLabel || (row.tagId !== null ? `#${row.tagId}` : '')
            const hasStaleLang = Boolean(
              row.targetLang && settingsLoaded && !favoriteLangs.includes(row.targetLang)
            )

            return (
              <div
                key={idx}
                className="grid gap-1.5 border-b pb-2.5 last:border-b-0 last:pb-0 sm:border-b-0 sm:pb-0"
              >
                <div className="grid items-center gap-1.5 sm:grid-cols-[1fr_1rem_1fr_2.125rem] sm:gap-2">
                  <div className="grid gap-1">
                    <span className="text-[11px] text-muted-foreground sm:hidden">
                      {t('settings.integrations.arr.tagColumn')}
                    </span>
                    <Select
                      value={row.tagId !== null ? String(row.tagId) : ''}
                      disabled={disabled}
                      onValueChange={(value) => {
                        const tagId = Number(value)
                        const found = remoteTagsById.get(tagId)
                        onChangeRule(idx, {
                          tagId,
                          tagLabel: found?.label ?? row.tagLabel
                        })
                      }}
                    >
                      <SelectTrigger
                        aria-label={t('settings.integrations.arr.tagAria', { n: idx + 1 })}
                        aria-invalid={
                          err === 'duplicateTag' || (err === 'incomplete' && row.tagId === null)
                            ? true
                            : undefined
                        }
                      >
                        <SelectValue placeholder={t('settings.integrations.arr.selectTag')} />
                      </SelectTrigger>
                      <SelectContent>
                        {remoteTags.map((tag) => (
                          <SelectItem key={tag.id} value={String(tag.id)}>
                            {tag.label}
                          </SelectItem>
                        ))}
                        {hasMissingSavedTag && row.tagId !== null ? (
                          <SelectItem value={String(row.tagId)}>
                            {tagsQuery.isSuccess
                              ? t('settings.integrations.arr.missingTagOption', {
                                  label: savedTagLabel,
                                  service: serviceName
                                })
                              : savedTagLabel}
                          </SelectItem>
                        ) : null}
                      </SelectContent>
                    </Select>
                  </div>

                  <span
                    aria-hidden
                    className="hidden text-center text-[13px] text-muted-foreground sm:block"
                  >
                    →
                  </span>

                  <div className="grid gap-1">
                    <span className="text-[11px] text-muted-foreground sm:hidden">
                      {t('settings.integrations.arr.langColumn')}
                    </span>
                    <Select
                      value={row.targetLang}
                      disabled={disabled}
                      onValueChange={(value) => onChangeRule(idx, { targetLang: value })}
                    >
                      <SelectTrigger
                        aria-label={t('settings.integrations.arr.langAria', { n: idx + 1 })}
                        aria-invalid={
                          err === 'notFavorite' || (err === 'incomplete' && !row.targetLang)
                            ? true
                            : undefined
                        }
                      >
                        <SelectValue placeholder={t('settings.integrations.arr.selectLang')} />
                      </SelectTrigger>
                      <SelectContent>
                        {favoriteLangs.map((tag) => (
                          <SelectItem key={tag} value={tag}>
                            {languageName(tag, i18n.language)}
                          </SelectItem>
                        ))}
                        {hasStaleLang ? (
                          <SelectItem value={row.targetLang}>
                            {t('settings.integrations.arr.langNotFavoriteOption', {
                              lang: languageName(row.targetLang, i18n.language)
                            })}
                          </SelectItem>
                        ) : null}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={disabled}
                      aria-label={t('settings.integrations.arr.removeRuleAria', { n: idx + 1 })}
                      title={t('settings.integrations.arr.removeRuleAria', { n: idx + 1 })}
                      onClick={() => onRemoveRule(idx)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </div>
                {err ? (
                  <p role="alert" className="text-xs text-destructive">
                    {t(`settings.integrations.arr.ruleError.${err}`)}
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      <div>
        <Button
          size="sm"
          disabled={
            disabled ||
            rows.length >= MAX_TAG_RULES ||
            remoteTags.length === 0 ||
            favoriteLangs.length === 0
          }
          onClick={onAddRule}
        >
          <Plus aria-hidden />
          {t('settings.integrations.arr.addRule')}
        </Button>
      </div>
    </div>
  )
}
