import { z } from 'zod'
import type { SubtitleCleanupOptions } from '../../shared/ipc-contract'

/** As quatro escolhas da limpeza, sempre juntas: no pedido de um job e na última lembrada. */
export const cleanupSchema = z.object({
  hearingImpaired: z.boolean(),
  keepLyrics: z.boolean(),
  removeTags: z.boolean(),
  removeEmoji: z.boolean()
}) satisfies z.ZodType<SubtitleCleanupOptions>
