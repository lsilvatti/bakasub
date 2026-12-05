import { z } from 'zod'
import type { IntegrationId, IntegrationNotifyAttempt } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { bazarrAppErrorCode, BazarrError, type BazarrClient } from '../integrations/bazarr-client'
import {
  bazarrTestInputSchema,
  integrationIdSchema,
  integrationSetInputSchema,
  jellyfinTestInputSchema,
  radarrTestInputSchema,
  sonarrTestInputSchema
} from '../integrations/integration-schema'
import type { IntegrationsService } from '../integrations/integrations.service'
import {
  jellyfinAppErrorCode,
  JellyfinError,
  type JellyfinClient
} from '../integrations/jellyfin-client'
import { radarrAppErrorCode, RadarrError, type RadarrClient } from '../integrations/radarr-client'
import { sonarrAppErrorCode, SonarrError, type SonarrClient } from '../integrations/sonarr-client'
import { redactor } from '../logging/secrets'
import { defineOperation, type AnyOperation } from './operation'

const idInput = z.object({ id: integrationIdSchema }).strict()

function mapJellyfinError(err: unknown): AppError | null {
  return err instanceof JellyfinError ? new AppError(jellyfinAppErrorCode(err), err.message) : null
}

function mapBazarrError(err: unknown): AppError | null {
  return err instanceof BazarrError ? new AppError(bazarrAppErrorCode(err), err.message) : null
}

function mapSonarrError(err: unknown): AppError | null {
  return err instanceof SonarrError ? new AppError(sonarrAppErrorCode(err), err.message) : null
}

function mapRadarrError(err: unknown): AppError | null {
  return err instanceof RadarrError ? new AppError(radarrAppErrorCode(err), err.message) : null
}

async function withIntegrationErrors<T>(
  mapError: (err: unknown) => AppError | null,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    const mapped = mapError(err)
    if (mapped) throw mapped
    throw err
  }
}

export function integrationOperations(deps: {
  integrations: IntegrationsService
  jellyfin: Pick<JellyfinClient, 'testConnection' | 'listLibraryFolders' | 'refreshAllLibraries'>
  bazarr: Pick<BazarrClient, 'testConnection' | 'readEmbeddedSubsSetting'>
  sonarr: Pick<SonarrClient, 'testConnection' | 'listRootFolders' | 'listTags'>
  radarr: Pick<RadarrClient, 'testConnection' | 'listRootFolders' | 'listTags'>
  postJobLastAttempt?: (id: IntegrationId) => IntegrationNotifyAttempt | null
  onIntegrationChanged?: (id: IntegrationId) => void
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
      handle: async (input) => {
        const res = await deps.integrations.set(input)
        deps.onIntegrationChanged?.(input.id)
        return res
      }
    }),
    defineOperation('integrations:clear-key', {
      input: idInput,
      handle: async ({ id }) => {
        const res = await deps.integrations.clearKey(id)
        deps.onIntegrationChanged?.(id)
        return res
      }
    }),
    defineOperation('integrations:jellyfin-test', {
      input: jellyfinTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapJellyfinError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.jellyfin.testConnection(input) : deps.jellyfin.testConnection()
        })
    }),
    defineOperation('integrations:jellyfin-folders', {
      handle: () =>
        withIntegrationErrors(mapJellyfinError, () => deps.jellyfin.listLibraryFolders())
    }),
    defineOperation('integrations:jellyfin-refresh', {
      handle: () =>
        withIntegrationErrors(mapJellyfinError, async () => {
          await deps.jellyfin.refreshAllLibraries()
          return { refreshed: true as const }
        })
    }),
    defineOperation('integrations:bazarr-test', {
      input: bazarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapBazarrError, async () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          const { version } = input
            ? await deps.bazarr.testConnection(input)
            : await deps.bazarr.testConnection()
          const embeddedSubs = await (
            input
              ? deps.bazarr.readEmbeddedSubsSetting(input)
              : deps.bazarr.readEmbeddedSubsSetting()
          ).catch(() => 'unknown' as const)
          return { version, embeddedSubs }
        })
    }),
    defineOperation('integrations:sonarr-test', {
      input: sonarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapSonarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.sonarr.testConnection(input) : deps.sonarr.testConnection()
        })
    }),
    defineOperation('integrations:sonarr-folders', {
      input: sonarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapSonarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.sonarr.listRootFolders(input) : deps.sonarr.listRootFolders()
        })
    }),
    defineOperation('integrations:sonarr-tags', {
      input: sonarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapSonarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.sonarr.listTags(input) : deps.sonarr.listTags()
        })
    }),
    defineOperation('integrations:radarr-test', {
      input: radarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapRadarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.radarr.testConnection(input) : deps.radarr.testConnection()
        })
    }),
    defineOperation('integrations:radarr-folders', {
      input: radarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapRadarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.radarr.listRootFolders(input) : deps.radarr.listRootFolders()
        })
    }),
    defineOperation('integrations:radarr-tags', {
      input: radarrTestInputSchema,
      handle: (input) =>
        withIntegrationErrors(mapRadarrError, () => {
          if (input?.apiKey) redactor.add(input.apiKey)
          return input ? deps.radarr.listTags(input) : deps.radarr.listTags()
        })
    }),
    defineOperation('integrations:last-attempt', {
      input: idInput,
      handle: ({ id }) => deps.postJobLastAttempt?.(id) ?? null
    })
  ]
}
