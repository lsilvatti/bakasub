import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type { IpcResult } from '@shared/ipc-contract'
import { AUTH_CONFIG_PATH, type AuthConfigInput, type AuthSettings } from '@shared/web-api'
import { qk } from '@renderer/data/query-keys'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { authSession } from './auth'

async function call(init?: RequestInit): Promise<AuthSettings | null> {
  let res: Response
  try {
    res = await fetch(AUTH_CONFIG_PATH, { cache: 'no-store', ...init })
  } catch (err) {
    throw new IpcCallError(
      'SERVER_UNREACHABLE',
      err instanceof Error ? err.message : 'fetch failed'
    )
  }
  const body = (await res.json().catch(() => null)) as IpcResult<AuthSettings | null> | null
  // A wrong current password (Settings) is also a 401, but the session is still valid.
  if (res.status === 401 && body?.ok === false && body.error.code === 'UNAUTHORIZED')
    authSession.markUnauthenticated()
  if (!body) throw new IpcCallError('SERVER_UNREACHABLE', `HTTP ${res.status}`)
  return unwrap(Promise.resolve(body))
}

/** Web UI only: how browsers sign in. Not part of `window.api` (the desktop has no sign-in). */
export const fetchAccessConfig = (): Promise<AuthSettings | null> => call()

/** Saves the access settings; a new user or password signs the other browsers out. */
export const saveAccessConfig = (input: AuthConfigInput): Promise<AuthSettings | null> =>
  call({
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  })

export const useAccessConfig = (): UseQueryResult<AuthSettings | null> =>
  useQuery({ queryKey: qk.settings.accessConfig(), queryFn: fetchAccessConfig, retry: false })

export function useSaveAccessConfig(): UseMutationResult<
  AuthSettings | null,
  Error,
  AuthConfigInput
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: saveAccessConfig,
    onSuccess: (settings) => {
      qc.setQueryData(qk.settings.accessConfig(), settings)
      // The sidebar shows "Sign out" only with a sign-in.
      void authSession.check()
    }
  })
}
