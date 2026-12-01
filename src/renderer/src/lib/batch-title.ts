import type { TFunction } from 'i18next'
import type { Batch } from '@shared/ipc-contract'

/** The stored name, or a label built in the UI language for a batch of loose files. */
export function batchTitle(batch: Pick<Batch, 'name' | 'total'>, t: TFunction): string {
  return batch.name ?? t('batch.files.fromFiles', { count: batch.total })
}
