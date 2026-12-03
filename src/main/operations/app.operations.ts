import { z } from 'zod'
import { AppError } from '../errors'
import { isAllowedExternalUrl } from '../services/external-links'
import type { AppInfoService } from '../services/app-info.service'
import type { AppUpdater, AutoCheckHandle } from '../services/app-updater'
import { defineOperation, type AnyOperation } from './operation'
import type { ExternalOpener } from './ports'

export function appOperations(deps: {
  appInfo: Pick<AppInfoService, 'get'>
  appUpdate: AppUpdater
  autoCheck: Pick<AutoCheckHandle, 'onboardingFinished'>
  opener: Pick<ExternalOpener, 'openUrl'>
}): AnyOperation[] {
  return [
    defineOperation('app:get-info', { handle: () => deps.appInfo.get() }),
    defineOperation('app:check-update', { handle: () => deps.appUpdate.check() }),
    defineOperation('app:get-update-state', { handle: () => deps.appUpdate.getStatus() }),
    defineOperation('app:download-update', { handle: () => deps.appUpdate.download() }),
    defineOperation('app:cancel-update-download', {
      handle: () => deps.appUpdate.cancelDownload()
    }),
    defineOperation('app:install-update', {
      input: z.object({ confirmJobs: z.boolean().optional() }).strict(),
      handle: (opts) => deps.appUpdate.install(opts)
    }),
    defineOperation('app:onboarding-finished', {
      handle: () => {
        deps.autoCheck.onboardingFinished()
        return { acknowledged: true as const }
      }
    }),
    defineOperation('app:open-external', {
      input: z.object({ url: z.string().max(2048) }),
      handle: async ({ url }) => {
        if (!isAllowedExternalUrl(url)) throw new AppError('URL_NOT_ALLOWED', 'URL not allowed')
        await deps.opener.openUrl(url)
        return { opened: true as const }
      }
    })
  ]
}
