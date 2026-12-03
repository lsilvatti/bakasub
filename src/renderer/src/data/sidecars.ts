import { useEffect, useState } from 'react'
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type {
  SidecarInstallResult,
  SidecarProgress,
  SidecarReport,
  SidecarToolStatus
} from '@shared/ipc-contract'
import { unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

export const useSidecarReport = (): UseQueryResult<SidecarReport> =>
  useQuery({ queryKey: qk.sidecars.report(), queryFn: () => unwrap(window.api.sidecars.check()) })

/** What the download action fetches: required tools without a current copy. */
export const installableTools = (tools: readonly SidecarToolStatus[]): string[] =>
  tools
    .filter((t) => t.required && t.state !== 'ok' && t.state !== 'unsupported')
    .map((t) => t.name)

/** ffmpeg's report line while there is no usable copy; `null` otherwise (or still checking). */
export function useMissingFfmpeg(): SidecarToolStatus | null {
  const tool = useSidecarReport().data?.tools.find((t) => t.name === 'ffmpeg')
  return tool && !tool.source ? tool : null
}

/** True when subtitles have to come out of an MP4 and there is no ffmpeg to do it. */
export function useNeedsFfmpeg(extracts: boolean): boolean {
  return useMissingFfmpeg() !== null && extracts
}

/** The Main says a tool stopped being available: the cached report is stale. */
export function useSidecarEvents(qc: QueryClient): void {
  useEffect(
    () =>
      window.api.events.on('sidecars:changed', () => {
        void qc.invalidateQueries({ queryKey: qk.sidecars.report() })
      }),
    [qc]
  )
}

const INSTALL_KEY = ['sidecars', 'install'] as const

/** True while any screen has an installation going: the Main runs one at a time. */
export const useInstallingSidecars = (): boolean => useIsMutating({ mutationKey: INSTALL_KEY }) > 0

/** Sends the install; call it through `useConfirmedInstall`, which asks first. */
export function useInstallSidecars(): UseMutationResult<SidecarInstallResult, Error, string[]> {
  const qc = useQueryClient()
  return useMutation({
    mutationKey: INSTALL_KEY,
    mutationFn: (tools: string[]) => unwrap(window.api.sidecars.install(tools)),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.sidecars.report() })
  })
}

/** Download/extract progress per archive, from `sidecars:progress`. */
export function useSidecarProgress(): Record<string, SidecarProgress> {
  const [byArchive, setByArchive] = useState<Record<string, SidecarProgress>>({})
  useEffect(
    () =>
      window.api.events.on('sidecars:progress', (p) =>
        setByArchive((prev) => ({ ...prev, [p.archive]: p }))
      ),
    []
  )
  return byArchive
}
