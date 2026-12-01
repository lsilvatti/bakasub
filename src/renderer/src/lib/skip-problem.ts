import { isMp4 } from '@shared/file-types'
import type { BatchPlanItem } from '@shared/ipc-contract'

/** Why a file of a batch plan was skipped; an MP4 without a usable track says so. */
export function skipProblem(
  item: BatchPlanItem
): NonNullable<BatchPlanItem['skipped']> | 'mp4-no-text' {
  const skipped = item.skipped!
  return isMp4(item.path) && skipped !== 'probe-failed' ? 'mp4-no-text' : skipped
}

/** The plan left out at least one MP4 for lack of a text track: the screen says what to do. */
export const hasMp4WithoutText = (items: readonly BatchPlanItem[]): boolean =>
  items.some((i) => i.skipped && skipProblem(i) === 'mp4-no-text')
