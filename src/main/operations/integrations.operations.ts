import { z } from 'zod'
import { AppError, type AppErrorCode } from '../errors'
import { integrationIdSchema, integrationSetInputSchema } from '../integrations/integration-schema'
import type { IntegrationsService } from '../integrations/integrations.service'
import { JellyfinError, type JellyfinClient } from '../integrations/jellyfin-client'
import { defineOperation, type AnyOperation } from './operation'

const idInput = z.object({ id: integrationIdSchema }).strict()

function toJellyfinAppError(err: unknown): never {
  if (!(err instanceof JellyfinError)) throw err
  const map: Record<string, AppErrorCode> = {
    DISABLED: 'JELLYFIN_DISABLED',
    UNCONFIGURED: 'JELLYFIN_UNCONFIGURED',
    UNAUTHORIZED: 'JELLYFIN_AUTH',
    UNREACHABLE: 'JELLYFIN_UNREACHABLE',
    TIMEOUT: 'JELLYFIN_TIMEOUT'
  }
  const code = map[err.code] ?? 'JELLYFIN_HTTP'
  throw new AppError(code, err.message)
}

async function withJellyfinErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    return toJellyfinAppError(err)
  }
}

export function integrationOperations(deps: {
  integrations: IntegrationsService
  jellyfin: Pick<JellyfinClient, 'testConnection' | 'listLibraryFolders' | 'refreshAllLibraries'>
}): AnyOperation[] {
  return [
    defineOperation('integrations:list', {
      handle: () => deps.integrations.list()
    }),
    defineOperation('integrations:get', {
      input: idInput,
      handle: ({ id }) => deps.integrations.get(id)
    }),
    defineOperation('integrations:set', {
      input: integrationSetInputSchema,
      handle: (input) => deps.integrations.set(input)
    }),
    defineOperation('integrations:clear-key', {
      input: idInput,
      handle: ({ id }) => deps.integrations.clearKey(id)
    }),
    defineOperation('integrations:jellyfin-test', {
      handle: () => withJellyfinErrors(() => deps.jellyfin.testConnection())
    }),
    defineOperation('integrations:jellyfin-folders', {
      handle: () => withJellyfinErrors(() => deps.jellyfin.listLibraryFolders())
    }),
    defineOperation('integrations:jellyfin-refresh', {
      handle: () =>
        withJellyfinErrors(async () => {
          await deps.jellyfin.refreshAllLibraries()
          return { refreshed: true as const }
        })
    })
  ]
}
