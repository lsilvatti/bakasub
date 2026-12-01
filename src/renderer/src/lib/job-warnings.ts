import type { TFunction } from 'i18next'
import type { JobWarning } from '@shared/ipc-contract'

/** A warning in the app language. Jobs saved before the codes keep their own sentence. */
export function jobWarningText(warning: JobWarning | string, t: TFunction): string {
  if (typeof warning === 'string') return warning
  switch (warning.code) {
    case 'free-quota':
      return t('jobs.warning.freeQuota', {
        count: warning.requests,
        remaining: warning.remaining
      })
    case 'media-not-sent':
      return t(warning.notesSent ? 'jobs.warning.onlyNotes' : 'jobs.warning.mediaNotSent')
    case 'auto-fixed':
      return t('jobs.warning.autoFixed', {
        list: warning.fixes
          .map((code) =>
            t(`fileCheck.code.${code}` as 'fileCheck.code.SRT_OVERLAP', {
              defaultValue: t('fileCheck.unknown', { code })
            })
          )
          .join(', ')
      })
    case 'output-mode':
      return t('jobs.warning.outputMode', { model: warning.model })
    case 'mp4-extracted':
      return t('mp4.extracted')
    case 'mp4-originals':
      return t('mp4.originals')
    case 'tool':
      return t('jobs.warning.tool', { message: warning.message })
  }
}
