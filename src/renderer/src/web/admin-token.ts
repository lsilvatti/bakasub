import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type { IpcResult } from '@shared/ipc-contract'
import { AUTH_TOKEN_PATH, AUTH_TOKEN_ROTATE_PATH, type AdminTokenInfo } from '@shared/web-api'
import { qk } from '@renderer/data/query-keys'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { authSession } from './auth'

async function call(path: string, init?: RequestInit): Promise<AdminTokenInfo> {
  let res: Response
  try {
    res = await fetch(path, { cache: 'no-store', ...init })
  } catch (err) {
    throw new IpcCallError(
      'SERVER_UNREACHABLE',
      err instanceof Error ? err.message : 'fetch failed'
    )
  }
  const body = (await res.json().catch(() => null)) as IpcResult<AdminTokenInfo> | null
  if (res.status === 401) authSession.markUnauthenticated()
  if (!body) throw new IpcCallError('SERVER_UNREACHABLE', `HTTP ${res.status}`)
  return unwrap(Promise.resolve(body))
}

/** Web UI only: the server's login token. Not part of `window.api` (the desktop has none). */
export const fetchAdminToken = (): Promise<AdminTokenInfo> => call(AUTH_TOKEN_PATH)

/** New login token; the server signs out every other browser and renews this session. */
export const rotateAdminToken = (): Promise<AdminTokenInfo> =>
  call(AUTH_TOKEN_ROTATE_PATH, { method: 'POST' })

export const useAdminToken = (): UseQueryResult<AdminTokenInfo> =>
  useQuery({
    queryKey: qk.settings.adminToken(),
    queryFn: fetchAdminToken,
    // A secret: kept in memory only while the screen is open.
    gcTime: 0,
    retry: false
  })

export function useRotateAdminToken(): UseMutationResult<AdminTokenInfo, Error, void> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: rotateAdminToken,
    onSuccess: (info) => qc.setQueryData(qk.settings.adminToken(), info)
  })
}
