import type { TFunction } from 'i18next'
import type { Batch } from '@shared/ipc-contract'

/**
 * The TMDB works of the batch, joined by bullets; else the stored name, or a label built in the
 * UI language for a batch of loose files.
 */
export function batchTitle(batch: Pick<Batch, 'name' | 'total' | 'works'>, t: TFunction): string {
  if (batch.works?.length) return batch.works.join(' • ')
  return batch.name ?? t('batch.files.fromFiles', { count: batch.total })
}
