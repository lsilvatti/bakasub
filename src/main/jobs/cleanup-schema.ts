import { z } from 'zod'
import type { SubtitleCleanupOptions } from '../../shared/ipc-contract'

/** All four cleanup options, always stored and passed together (job requests and last-used preference). */
export const cleanupSchema = z.object({
  hearingImpaired: z.boolean(),
  keepLyrics: z.boolean(),
  removeTags: z.boolean(),
  removeEmoji: z.boolean()
}) satisfies z.ZodType<SubtitleCleanupOptions>
