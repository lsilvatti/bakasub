import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type { IpcResult } from '@shared/ipc-contract'
import {
  AUTH_CONFIG_PATH,
  AUTH_LOGOUT_ALL_PATH,
  type AuthConfigInput,
  type AuthSettings
} from '@shared/web-api'
import { qk } from '@renderer/data/query-keys'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { authSession } from './auth'

async function call<T = AuthSettings | null>(
  init?: RequestInit,
  path: string = AUTH_CONFIG_PATH
): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { cache: 'no-store', ...init })
  } catch (err) {
    throw new IpcCallError(
      'SERVER_UNREACHABLE',
      err instanceof Error ? err.message : 'fetch failed'
    )
  }
  const body = (await res.json().catch(() => null)) as IpcResult<T> | null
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

/** Signs every other browser out; this one gets a new session (Set-Cookie on the response). */
export const signOutEverywhere = (): Promise<unknown> =>
  call<unknown>({ method: 'POST' }, AUTH_LOGOUT_ALL_PATH)

export const useSignOutEverywhere = (): UseMutationResult<unknown, Error, void> =>
  useMutation({ mutationFn: signOutEverywhere })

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
