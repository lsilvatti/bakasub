import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { IpcResult } from '@shared/ipc-contract'
import { FS_LIST_PATH, type VolumeListing, type VolumeShow } from '@shared/web-api'
import { qk } from '@renderer/data/query-keys'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { isWebApp } from '@renderer/lib/runtime'
import { authSession } from './auth'

/**
 * One folder of the server's mounted roots (`null` = the roots). Not part of `window.api`.
 * `query` asks the server to keep only matching names, for folders it lists partially.
 */
export async function listVolume(
  path: string | null,
  show: VolumeShow,
  query = ''
): Promise<VolumeListing> {
  const q = new URLSearchParams({ show })
  if (path) q.set('path', path)
  if (query) q.set('query', query)
  let res: Response
  try {
    res = await fetch(`${FS_LIST_PATH}?${q}`)
  } catch (err) {
    throw new IpcCallError(
      'SERVER_UNREACHABLE',
      err instanceof Error ? err.message : 'fetch failed'
    )
  }
  const body = (await res.json().catch(() => null)) as IpcResult<VolumeListing> | null
  if (res.status === 401 && isWebApp()) authSession.markUnauthenticated()
  if (!body) throw new IpcCallError('SERVER_UNREACHABLE', `HTTP ${res.status}`)
  return unwrap(Promise.resolve(body))
}

export const useVolumeListing = (
  path: string | null,
  show: VolumeShow,
  query = '',
  enabled = true
): UseQueryResult<VolumeListing> =>
  useQuery({
    queryKey: qk.files.volume(show, path, query),
    queryFn: () => listVolume(path, show, query),
    enabled,
    // Files appear while the person browses (a download finishing): always read again.
    staleTime: 0,
    gcTime: 60_000,
    retry: false
  })

/** Root + the segments under it, each one a place to jump back to. */
export function crumbsOf(root: string, path: string): { name: string; path: string }[] {
  const crumbs = [{ name: root, path: root }]
  let at = root
  for (const seg of path.slice(root.length).split('/').filter(Boolean)) {
    at = at.endsWith('/') ? at + seg : `${at}/${seg}`
    crumbs.push({ name: seg, path: at })
  }
  return crumbs
}
