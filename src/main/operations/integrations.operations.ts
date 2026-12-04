import { z } from 'zod'
import type { IntegrationId, IntegrationNotifyAttempt } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import {
  integrationIdSchema,
  integrationSetInputSchema,
  jellyfinTestInputSchema
} from '../integrations/integration-schema'
import type { IntegrationsService } from '../integrations/integrations.service'
import {
  jellyfinAppErrorCode,
  JellyfinError,
  type JellyfinClient
} from '../integrations/jellyfin-client'
import { redactor } from '../logging/secrets'
import { defineOperation, type AnyOperation } from './operation'

const idInput = z.object({ id: integrationIdSchema }).strict()

function toJellyfinAppError(err: unknown): never {
  if (!(err instanceof JellyfinError)) throw err
  throw new AppError(jellyfinAppErrorCode(err), err.message)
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
  postJobLastAttempt?: (id: IntegrationId) => IntegrationNotifyAttempt | null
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
      input: jellyfinTestInputSchema,
      handle: (input) =>
        withJellyfinErrors(() => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.jellyfin.testConnection(input) : deps.jellyfin.testConnection()
        })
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
    }),
    defineOperation('integrations:last-attempt', {
      input: idInput,
      handle: ({ id }) => deps.postJobLastAttempt?.(id) ?? null
    })
  ]
}
