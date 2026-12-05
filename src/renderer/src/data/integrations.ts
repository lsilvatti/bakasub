import { useEffect } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type {
  ArrRootFolder,
  ArrServerInfo,
  ArrTag,
  BazarrServerInfo,
  BazarrTestRequest,
  IntegrationId,
  IntegrationNotifyAttempt,
  IntegrationSetRequest,
  IntegrationState,
  IntegrationTestRequest,
  JellyfinLibraryFolder,
  JellyfinServerInfo,
  JellyfinTestRequest
} from '@shared/ipc-contract'
import { unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

export type IntegrationPatch = Omit<IntegrationSetRequest, 'id'>

function removeRemoteStatusQueries(qc: ReturnType<typeof useQueryClient>, id: IntegrationId): void {
  if (id === 'jellyfin') {
    qc.removeQueries({ queryKey: qk.integrations.jellyfinFolders() })
  } else if (id === 'bazarr') {
    qc.removeQueries({ queryKey: qk.integrations.bazarrStatus() })
  } else if (id === 'sonarr') {
    qc.removeQueries({ queryKey: qk.integrations.sonarrFolders() })
    qc.removeQueries({ queryKey: qk.integrations.sonarrTags() })
    qc.removeQueries({ queryKey: qk.library.sonarr() })
  } else if (id === 'radarr') {
    qc.removeQueries({ queryKey: qk.integrations.radarrFolders() })
    qc.removeQueries({ queryKey: qk.integrations.radarrTags() })
    qc.removeQueries({ queryKey: qk.library.radarr() })
  }
}

export const useIntegration = (
  id: IntegrationId,
  opts?: { enabled?: boolean }
): UseQueryResult<IntegrationState> =>
  useQuery({
    queryKey: qk.integrations.get(id),
    queryFn: () => unwrap(window.api.integrations.get(id)),
    enabled: opts?.enabled ?? true
  })

export function useSetIntegration(
  id: IntegrationId
): UseMutationResult<IntegrationState, Error, IntegrationPatch> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch) => unwrap(window.api.integrations.set({ ...patch, id })),
    onSuccess: (next, patch) => {
      const prev = qc.getQueryData<IntegrationState>(qk.integrations.get(id))
      qc.setQueryData(qk.integrations.get(id), next)
      const urlChanged = prev !== undefined ? next.url !== prev.url : patch.url !== undefined
      const keyChanged = typeof patch.apiKey === 'string' || patch.apiKey === null
      if (!next.enabled || !next.hasKey || !next.url || urlChanged || keyChanged) {
        removeRemoteStatusQueries(qc, id)
      } else if (id === 'sonarr') {
        void qc.invalidateQueries({ queryKey: qk.library.sonarr() })
      } else if (id === 'radarr') {
        void qc.invalidateQueries({ queryKey: qk.library.radarr() })
      }
    }
  })
}

export function useClearIntegrationKey(
  id: IntegrationId
): UseMutationResult<IntegrationState, Error, void> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(window.api.integrations.clearKey(id)),
    onSuccess: (next) => {
      qc.setQueryData(qk.integrations.get(id), next)
      removeRemoteStatusQueries(qc, id)
    }
  })
}

export function useJellyfinTest(): UseMutationResult<
  JellyfinServerInfo,
  Error,
  JellyfinTestRequest | void
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input) => unwrap(window.api.integrations.jellyfinTest(input ?? undefined)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.integrations.jellyfinFolders() })
    }
  })
}

export const useJellyfinFolders = (enabled: boolean): UseQueryResult<JellyfinLibraryFolder[]> =>
  useQuery({
    queryKey: qk.integrations.jellyfinFolders(),
    queryFn: () => unwrap(window.api.integrations.jellyfinFolders()),
    enabled,
    retry: false
  })

export function useJellyfinRefresh(): UseMutationResult<{ refreshed: true }, Error, void> {
  return useMutation({
    mutationFn: () => unwrap(window.api.integrations.jellyfinRefresh())
  })
}

export function useBazarrTest(): UseMutationResult<
  BazarrServerInfo,
  Error,
  BazarrTestRequest | void
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input) => unwrap(window.api.integrations.bazarrTest(input ?? undefined)),
    onSuccess: (data, input) => {
      if (input === undefined) {
        qc.setQueryData(qk.integrations.bazarrStatus(), data)
      }
    }
  })
}

export const useBazarrStatus = (enabled: boolean): UseQueryResult<BazarrServerInfo> =>
  useQuery({
    queryKey: qk.integrations.bazarrStatus(),
    queryFn: () => unwrap(window.api.integrations.bazarrTest()),
    enabled,
    retry: false
  })

export type ArrIntegrationId = 'sonarr' | 'radarr'

export interface ArrFoldersDraft {
  url?: string
  apiKey?: string
  /** Non-secret key revision so draft folder cache refreshes on key edits without storing the secret. */
  keySig?: string
}

export function useArrTest(
  id: ArrIntegrationId
): UseMutationResult<ArrServerInfo, Error, IntegrationTestRequest | void> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input) =>
      unwrap(
        id === 'sonarr'
          ? window.api.integrations.sonarrTest(input ?? undefined)
          : window.api.integrations.radarrTest(input ?? undefined)
      ),
    onSuccess: (_data, input) => {
      if (!input) {
        const foldersKey =
          id === 'sonarr' ? qk.integrations.sonarrFolders() : qk.integrations.radarrFolders()
        const tagsKey =
          id === 'sonarr' ? qk.integrations.sonarrTags() : qk.integrations.radarrTags()
        void qc.invalidateQueries({ queryKey: foldersKey })
        void qc.invalidateQueries({ queryKey: tagsKey })
      }
    }
  })
}

export function useArrFolders(
  id: ArrIntegrationId,
  enabled: boolean,
  draft?: ArrFoldersDraft
): UseQueryResult<ArrRootFolder[]> {
  const baseKey =
    id === 'sonarr' ? qk.integrations.sonarrFolders() : qk.integrations.radarrFolders()
  const hasDraft = Boolean(draft && (draft.url !== undefined || draft.apiKey !== undefined))
  const queryKey = hasDraft
    ? ([...baseKey, 'draft', draft?.url ?? '', draft?.keySig ?? ''] as const)
    : baseKey

  return useQuery({
    queryKey,
    queryFn: () => {
      const payload: IntegrationTestRequest | undefined = hasDraft
        ? {
            ...(draft?.url !== undefined ? { url: draft.url } : {}),
            ...(draft?.apiKey !== undefined ? { apiKey: draft.apiKey } : {})
          }
        : undefined
      return unwrap(
        id === 'sonarr'
          ? window.api.integrations.sonarrFolders(payload)
          : window.api.integrations.radarrFolders(payload)
      )
    },
    enabled,
    retry: false
  })
}

export function useArrTags(
  id: ArrIntegrationId,
  enabled: boolean,
  draft?: ArrFoldersDraft
): UseQueryResult<ArrTag[]> {
  const baseKey = id === 'sonarr' ? qk.integrations.sonarrTags() : qk.integrations.radarrTags()
  const hasDraft = Boolean(draft && (draft.url !== undefined || draft.apiKey !== undefined))
  const queryKey = hasDraft
    ? ([...baseKey, 'draft', draft?.url ?? '', draft?.keySig ?? ''] as const)
    : baseKey

  return useQuery({
    queryKey,
    queryFn: () => {
      const payload: IntegrationTestRequest | undefined = hasDraft
        ? {
            ...(draft?.url !== undefined ? { url: draft.url } : {}),
            ...(draft?.apiKey !== undefined ? { apiKey: draft.apiKey } : {})
          }
        : undefined
      return unwrap(
        id === 'sonarr'
          ? window.api.integrations.sonarrTags(payload)
          : window.api.integrations.radarrTags(payload)
      )
    },
    enabled,
    retry: false
  })
}

export const useIntegrationLastAttempt = (
  id: IntegrationId
): UseQueryResult<IntegrationNotifyAttempt | null> =>
  useQuery({
    queryKey: qk.integrations.lastAttempt(id),
    queryFn: () => unwrap(window.api.integrations.lastAttempt(id)),
    staleTime: 0
  })

/** Subscribes once (app root) to `integrations:attempt` so Settings reflects live post-job attempts. */
export function useIntegrationEvents(qc: ReturnType<typeof useQueryClient>, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    return window.api.events.on('integrations:attempt', ({ id, attempt }) => {
      qc.setQueryData(qk.integrations.lastAttempt(id), attempt)
    })
  }, [qc, enabled])
}
