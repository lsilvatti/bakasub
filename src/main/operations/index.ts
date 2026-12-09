import type { IntegrationId, IntegrationNotifyAttempt } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { BatchService } from '../batch/batch-service'
import type { IntegrationsService } from '../integrations/integrations.service'
import type { RadarrLibraryService, SonarrLibraryService } from '../integrations/arr-library'
import type { BazarrClient } from '../integrations/bazarr-client'
import type { JellyfinClient } from '../integrations/jellyfin-client'
import type { RadarrClient } from '../integrations/radarr-client'
import type { SonarrClient } from '../integrations/sonarr-client'
import type { JobManager } from '../jobs/job-manager'
import type { FreeQuota } from '../llm/free-quota'
import type { ModelCatalog } from '../llm/model-catalog'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import type { MediaContextService } from '../media-context/media-context.service'
import type { TmdbClient } from '../media-context/tmdb-client'
import type { JobMemoryService } from '../memory/job-memory.service'
import type { StartPreviewService } from '../preflight/start-preview'
import type { PresetService } from '../presets/preset.service'
import type { AppInfoService } from '../services/app-info.service'
import type { AppUpdater, AutoCheckHandle } from '../services/app-updater'
import type { UiLanguage } from '../services/ui-language'
import type { PreferencesService } from '../settings/preferences.service'
import type { SecretVault } from '../settings/secret-vault'
import type { VideoToolManager } from '../sidecars/types'
import { appOperations } from './app.operations'
import { batchOperations } from './batches.operations'
import { fileOperations } from './files.operations'
import { integrationOperations } from './integrations.operations'
import { jobOperations } from './jobs.operations'
import { libraryOperations } from './library.operations'
import { logOperations, type LogAccess } from './logs.operations'
import { mediaContextOperations } from './media-context.operations'
import { mediaOperations } from './media.operations'
import { memoryOperations } from './memory.operations'
import type { ExternalOpener } from './ports'
import { presetOperations } from './presets.operations'
import { OperationRegistry } from './registry'
import type { AnyOperation } from './operation'
import { settingsOperations } from './settings.operations'
import { sidecarOperations } from './sidecars.operations'
import { subtitleOperations, type SubtitleSourcePorts } from './subtitles.operations'

export type { AnyOperation, Operation, OperationContext } from './operation'
export type { ExternalOpener, FileFilter, FilePicker } from './ports'
export type { LogAccess } from './logs.operations'
export { OperationRegistry } from './registry'
export {
  INTERNAL_ERROR_MESSAGE,
  runOperation,
  type OperationLog,
  type RunOperationOptions
} from './run-operation'

export interface OperationDependencies {
  appInfo: Pick<AppInfoService, 'get'>
  appUpdate: AppUpdater
  autoCheck: Pick<AutoCheckHandle, 'onboardingFinished'>
  sidecars: Pick<VideoToolManager, 'check' | 'plan' | 'install' | 'cancel'>
  memory: JobMemoryService
  vault: SecretVault
  preferences: PreferencesService
  integrations: IntegrationsService
  jellyfin: JellyfinClient
  bazarr: Pick<BazarrClient, 'testConnection' | 'readEmbeddedSubsSetting'>
  sonarr: Pick<SonarrClient, 'testConnection' | 'listRootFolders' | 'listTags'>
  radarr: Pick<RadarrClient, 'testConnection' | 'listRootFolders' | 'listTags'>
  sonarrLibrary: Pick<SonarrLibraryService, 'listSeries' | 'getSeriesDetail' | 'prioritize'>
  radarrLibrary: Pick<RadarrLibraryService, 'listMovies' | 'getMovieDetail' | 'prioritize'>
  postJobLastAttempt: (id: IntegrationId) => IntegrationNotifyAttempt | null
  onIntegrationChanged?: (id: IntegrationId) => void
  presets: PresetService
  jobs: JobManager
  startPreview: StartPreviewService
  mkv: MkvToolnix
  models: ModelCatalog
  batches: BatchService
  tmdb: TmdbClient
  mediaContext: MediaContextService
  freeQuota: FreeQuota
  validateApiKey: (key: string) => Promise<unknown>
  subtitleSources: SubtitleSourcePorts
  logs: LogAccess
  opener: ExternalOpener
  /** Gates `integrations:*` and `library:*` handlers behind the desktop feature flag. Defaults to `true`. */
  integrationsEnabled?: boolean
  /** App language for the text of native dialogs. */
  language: () => Promise<UiLanguage>
}

function guardIntegrationsEnabled(ops: AnyOperation[], enabled: boolean): AnyOperation[] {
  if (enabled) return ops
  return ops.map((op) => ({
    ...op,
    handle: () => {
      throw new AppError('INTEGRATIONS_DISABLED', 'Integrations are disabled on desktop')
    }
  }))
}

/** Composition root of the operations. One file per domain; no transport, no `electron`. */
export function createOperations(deps: OperationDependencies): OperationRegistry {
  const integrationsEnabled = deps.integrationsEnabled ?? true
  return new OperationRegistry([
    ...appOperations(deps),
    ...sidecarOperations(deps),
    ...memoryOperations(deps),
    ...settingsOperations(deps),
    ...guardIntegrationsEnabled(integrationOperations(deps), integrationsEnabled),
    ...presetOperations(deps),
    ...jobOperations(deps),
    ...mediaOperations(deps),
    ...fileOperations(),
    ...batchOperations(deps),
    ...logOperations(deps),
    ...mediaContextOperations(deps),
    ...subtitleOperations(deps),
    ...guardIntegrationsEnabled(libraryOperations(deps), integrationsEnabled)
  ])
}
