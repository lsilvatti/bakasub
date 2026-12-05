import { useEffect, useRef, useState, type FormEvent } from 'react'
import { type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type {
  IntegrationId,
  IntegrationState,
  IntegrationTestRequest,
  PathMapping
} from '@shared/ipc-contract'
import {
  useClearIntegrationKey,
  useIntegration,
  useSetIntegration,
  type IntegrationPatch
} from '@renderer/data/integrations'
import {
  normalizeClientUrl,
  sameMappings,
  validateMappingRows,
  type MappingRowError
} from './validation'

export interface IntegrationDraftState {
  integration: UseQueryResult<IntegrationState>
  data: IntegrationState | undefined
  shownUrl: string
  urlCheck: { ok: true; normalized: string } | { ok: false }
  urlInvalid: boolean
  urlDirty: boolean
  keyDraft: string
  trimmedKey: string
  keyDirty: boolean
  editingKey: boolean
  shownMappings: PathMapping[]
  mappingsDirty: boolean
  dirty: boolean
  connectionDirty: boolean
  hasAnyKey: boolean
  canQueryRemote: boolean
  connectionTested: boolean
  mappingCheck: {
    valid: boolean
    rowErrors: (MappingRowError | null)[]
    savable: PathMapping[]
  }
  rowErrors: (MappingRowError | null)[]
  setDraftUrl: React.Dispatch<React.SetStateAction<string | null>>
  setKeyDraft: React.Dispatch<React.SetStateAction<string>>
  setEditingKey: React.Dispatch<React.SetStateAction<boolean>>
  setDraftMappings: React.Dispatch<React.SetStateAction<PathMapping[] | null>>
  setValidateMappings: React.Dispatch<React.SetStateAction<boolean>>
  setTestedConnection: React.Dispatch<React.SetStateAction<{ url: string; key: string } | null>>
}

/** Manages draft form inputs, validation and dirty tracking for an integration sub-tab. */
export function useIntegrationDraft(id: IntegrationId): IntegrationDraftState {
  const integration = useIntegration(id)
  const [draftUrl, setDraftUrl] = useState<string | null>(null)
  const [keyDraft, setKeyDraft] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [draftMappings, setDraftMappings] = useState<PathMapping[] | null>(null)
  const [validateMappings, setValidateMappings] = useState(false)
  const [testedConnection, setTestedConnection] = useState<{ url: string; key: string } | null>(
    null
  )

  const data = integration.data
  const shownUrl = draftUrl ?? data?.url ?? ''
  const urlCheck = normalizeClientUrl(shownUrl)
  const urlInvalid = !urlCheck.ok

  const urlDirty =
    data !== undefined &&
    draftUrl !== null &&
    (urlCheck.ok ? urlCheck.normalized !== data.url : shownUrl !== data.url)
  const trimmedKey = keyDraft.trim()
  const keyDirty = trimmedKey !== ''

  const shownMappings = draftMappings ?? data?.pathMappings ?? []
  const nonEmptyDraftMappings = shownMappings
    .filter((r) => r.from.trim() !== '' || r.to.trim() !== '')
    .map((r) => ({ from: r.from.trim(), to: r.to.trim() }))
  const mappingsDirty =
    data !== undefined &&
    draftMappings !== null &&
    !sameMappings(nonEmptyDraftMappings, data.pathMappings)

  const canQueryRemote = Boolean(
    data?.enabled && data.hasKey && data.url.trim() !== '' && !urlDirty && !keyDirty && urlCheck.ok
  )

  const dirty = urlDirty || keyDirty || mappingsDirty
  const connectionDirty = urlDirty || keyDirty
  const hasAnyKey = Boolean(data?.hasKey) || keyDirty

  const currentConnectionSig =
    urlCheck.ok && shownUrl.trim() !== '' && hasAnyKey
      ? { url: urlCheck.normalized, key: trimmedKey }
      : null
  const connectionTested =
    currentConnectionSig !== null &&
    testedConnection !== null &&
    testedConnection.url === currentConnectionSig.url &&
    testedConnection.key === currentConnectionSig.key

  const mappingCheck = validateMappingRows(shownMappings)
  const rowErrors = validateMappings ? mappingCheck.rowErrors : []

  return {
    integration,
    data,
    shownUrl,
    urlCheck,
    urlInvalid,
    urlDirty,
    keyDraft,
    trimmedKey,
    keyDirty,
    editingKey,
    shownMappings,
    mappingsDirty,
    dirty,
    connectionDirty,
    hasAnyKey,
    canQueryRemote,
    connectionTested,
    mappingCheck,
    rowErrors,
    setDraftUrl,
    setKeyDraft,
    setEditingKey,
    setDraftMappings,
    setValidateMappings,
    setTestedConnection
  }
}

export interface IntegrationActionsState {
  disabled: boolean
  isConnected: boolean
  connectionReadyToSave: boolean
  isSaving: boolean
  isTesting: boolean
  isRemovingKey: boolean
  canSave: boolean
  canTest: boolean
  saveError: unknown
  clearKeyError: unknown
  handleSave: (e: FormEvent) => Promise<void>
  handleDiscard: () => void
  handleToggle: (enabled: boolean) => void
  handleRemoveKey: () => void
  handleTest: () => Promise<void>
  handleUrlChange: (value: string) => void
  handleKeyChange: (value: string) => void
  handleStartReplaceKey: () => void
  handleCancelReplaceKey: () => void
  handleAddMapping: () => void
  handleChangeMapping: (index: number, patch: Partial<PathMapping>) => void
  handleRemoveMapping: (index: number) => void
  resetSaveError: () => void
}

/** Coordinates toggle, test-before-save, key clear/replace and path-mapping mutations. */
export function useIntegrationActions<TTestData>({
  id,
  draft,
  testMutation,
  remoteConnected,
  extraBusy = false,
  extraDirty = false,
  buildExtraPatch,
  onAfterSave,
  onDiscardExtra,
  onConnectedChange
}: {
  id: IntegrationId
  draft: IntegrationDraftState
  testMutation: UseMutationResult<TTestData, Error, IntegrationTestRequest | void>
  remoteConnected: boolean
  extraBusy?: boolean
  extraDirty?: boolean
  /** Returns extra patch fields to save, or `null` when extra validation fails. */
  buildExtraPatch?: () => IntegrationPatch | null
  onAfterSave?: (patch: IntegrationPatch) => void
  onDiscardExtra?: () => void
  onConnectedChange?: (connected: boolean) => void
}): IntegrationActionsState {
  const { t } = useTranslation()
  const toggleMutation = useSetIntegration(id)
  const saveMutation = useSetIntegration(id)
  const clearKeyMutation = useClearIntegrationKey(id)

  const [pendingSave, setPendingSave] = useState(false)
  const [pendingTest, setPendingTest] = useState(false)
  const saveRunningRef = useRef(false)
  const testRunningRef = useRef(false)

  const { data } = draft
  const isConnected = Boolean(
    data?.enabled && data.hasKey && (testMutation.isSuccess || remoteConnected)
  )

  useEffect(() => {
    onConnectedChange?.(isConnected)
  }, [isConnected, onConnectedChange])

  const disabled = !data?.enabled
  const connectionReadyToSave = draft.connectionDirty ? draft.connectionTested : isConnected

  const isSaving = saveMutation.isPending || pendingSave
  const isTesting = testMutation.isPending || pendingTest
  const isRemovingKey = clearKeyMutation.isPending

  const canSave =
    !disabled &&
    (draft.dirty || extraDirty) &&
    connectionReadyToSave &&
    !isSaving &&
    !isTesting &&
    !extraBusy &&
    !isRemovingKey

  const canTest =
    Boolean(data?.enabled) &&
    draft.hasAnyKey &&
    draft.shownUrl.trim() !== '' &&
    draft.urlCheck.ok &&
    !isTesting &&
    !isSaving &&
    !extraBusy &&
    !isRemovingKey

  const handleSave = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!canSave || saveRunningRef.current) return
    if (draft.urlDirty && !draft.urlCheck.ok) return
    const mappingInvalid = draft.mappingsDirty && !draft.mappingCheck.valid
    if (mappingInvalid) {
      draft.setValidateMappings(true)
    }
    const extraPatch = buildExtraPatch ? buildExtraPatch() : {}
    if (mappingInvalid || extraPatch === null) {
      return
    }
    const patch: IntegrationPatch = { ...extraPatch }
    if (draft.urlDirty && draft.urlCheck.ok) patch.url = draft.urlCheck.normalized
    if (draft.keyDirty) patch.apiKey = draft.trimmedKey
    if (draft.mappingsDirty) patch.pathMappings = draft.mappingCheck.savable

    saveRunningRef.current = true
    setPendingSave(true)
    try {
      await saveMutation.mutateAsync(patch)
      if (patch.url !== undefined) {
        const savedUrl = patch.url
        draft.setDraftUrl((cur) => {
          if (cur === null) return null
          const parsed = normalizeClientUrl(cur)
          return parsed.ok && parsed.normalized === savedUrl ? null : cur
        })
      }
      if (patch.apiKey !== undefined) {
        draft.setKeyDraft('')
        draft.setEditingKey(false)
      }
      if (patch.pathMappings !== undefined) {
        draft.setDraftMappings(null)
        draft.setValidateMappings(false)
      }
      onAfterSave?.(patch)
      draft.setTestedConnection(null)
      toast.success(t('settings.integrations.saved'))
    } catch {
      // `saveMutation.error` is displayed inline in the footer.
    } finally {
      saveRunningRef.current = false
      setPendingSave(false)
    }
  }

  const handleDiscard = (): void => {
    saveMutation.reset()
    clearKeyMutation.reset()
    testMutation.reset()
    draft.setTestedConnection(null)
    draft.setDraftUrl(null)
    draft.setKeyDraft('')
    draft.setEditingKey(false)
    draft.setDraftMappings(null)
    draft.setValidateMappings(false)
    onDiscardExtra?.()
  }

  const handleToggle = (enabled: boolean): void => {
    if (!enabled) {
      testMutation.reset()
      saveMutation.reset()
      draft.setTestedConnection(null)
    }
    toggleMutation.mutate({ enabled })
  }

  const handleRemoveKey = (): void => {
    testMutation.reset()
    saveMutation.reset()
    draft.setTestedConnection(null)
    draft.setKeyDraft('')
    draft.setEditingKey(false)
    clearKeyMutation.mutate()
  }

  const handleTest = async (): Promise<void> => {
    if (!canTest || testRunningRef.current || !draft.urlCheck.ok) return
    testRunningRef.current = true
    setPendingTest(true)
    const sig = { url: draft.urlCheck.normalized, key: draft.trimmedKey }
    const payload: IntegrationTestRequest = {}
    if (draft.urlDirty) payload.url = draft.urlCheck.normalized
    if (draft.keyDirty) payload.apiKey = draft.trimmedKey
    const hasDraft = payload.url !== undefined || payload.apiKey !== undefined
    try {
      await testMutation.mutateAsync(hasDraft ? payload : undefined)
      draft.setTestedConnection(sig)
    } catch {
      draft.setTestedConnection(null)
    } finally {
      testRunningRef.current = false
      setPendingTest(false)
    }
  }

  const handleUrlChange = (value: string): void => {
    saveMutation.reset()
    testMutation.reset()
    draft.setTestedConnection(null)
    draft.setDraftUrl(value)
  }

  const handleKeyChange = (value: string): void => {
    saveMutation.reset()
    clearKeyMutation.reset()
    testMutation.reset()
    draft.setTestedConnection(null)
    draft.setKeyDraft(value)
  }

  const handleStartReplaceKey = (): void => {
    clearKeyMutation.reset()
    draft.setEditingKey(true)
  }

  const handleCancelReplaceKey = (): void => {
    saveMutation.reset()
    testMutation.reset()
    draft.setTestedConnection(null)
    draft.setKeyDraft('')
    draft.setEditingKey(false)
  }

  const handleAddMapping = (): void => {
    saveMutation.reset()
    draft.setValidateMappings(false)
    draft.setDraftMappings([...draft.shownMappings, { from: '', to: '' }])
  }

  const handleChangeMapping = (index: number, patch: Partial<PathMapping>): void => {
    saveMutation.reset()
    draft.setDraftMappings(
      draft.shownMappings.map((row, idx) => (idx === index ? { ...row, ...patch } : row))
    )
  }

  const handleRemoveMapping = (index: number): void => {
    saveMutation.reset()
    draft.setValidateMappings(false)
    draft.setDraftMappings(draft.shownMappings.filter((_, idx) => idx !== index))
  }

  return {
    disabled,
    isConnected,
    connectionReadyToSave,
    isSaving,
    isTesting,
    isRemovingKey,
    canSave,
    canTest,
    saveError: saveMutation.error,
    clearKeyError: clearKeyMutation.error,
    handleSave,
    handleDiscard,
    handleToggle,
    handleRemoveKey,
    handleTest,
    handleUrlChange,
    handleKeyChange,
    handleStartReplaceKey,
    handleCancelReplaceKey,
    handleAddMapping,
    handleChangeMapping,
    handleRemoveMapping,
    resetSaveError: () => saveMutation.reset()
  }
}
