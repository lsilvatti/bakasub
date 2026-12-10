import { z } from 'zod'
import type { ModelList, OpenDialogKind } from '../../shared/ipc-contract'
import type { FreeQuota } from '../llm/free-quota'
import type { ModelCatalog } from '../llm/model-catalog'
import { recommendedIds } from '../llm/recommended-models'
import { discoverLooseSubtitles } from '../media/loose-subtitles'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import {
  MAX_SUBTITLE_BYTES,
  MEDIA_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  validateInputFile
} from '../media/path-guard'
import { episodeCost } from '../preflight/episode-cost'
import { dialogText } from '../services/dialog-texts'
import type { UiLanguage } from '../services/ui-language'
import { defineOperation, type AnyOperation } from './operation'
import type { FileFilter } from './ports'

const EXTENSIONS: Readonly<Record<OpenDialogKind, readonly string[]>> = {
  media: MEDIA_EXTENSIONS,
  subtitle: SUBTITLE_EXTENSIONS,
  any: [...MEDIA_EXTENSIONS, ...SUBTITLE_EXTENSIONS]
}

function filters(kind: OpenDialogKind, lang: UiLanguage): FileFilter[] {
  const t = dialogText(lang)
  const names = { media: t.videoFiles, subtitle: t.subtitleFiles, any: t.videoAndSubtitleFiles }
  return [{ name: names[kind], extensions: EXTENSIONS[kind].map((e) => e.slice(1)) }]
}

export function mediaOperations(deps: {
  mkv: Pick<MkvToolnix, 'probe'>
  models: ModelCatalog
  freeQuota: Pick<FreeQuota, 'status'>
  language: () => Promise<UiLanguage>
}): AnyOperation[] {
  return [
    defineOperation('media:probe', {
      input: z.object({
        path: z.string().min(1).max(4096),
        targetLang: z.string().min(1).max(64).optional()
      }),
      handle: async ({ path, targetLang }, ctx) => {
        const file = await validateInputFile(path, MEDIA_EXTENSIONS)
        // The listing never fails the probe: an unreadable folder is an empty list (and a log).
        const [info, looseSubtitles] = await Promise.all([
          deps.mkv.probe(file.path),
          discoverLooseSubtitles(file.path, { targetLang, confine: ctx.confinePath })
        ])
        return { ...info, subtitles: [...info.subtitles], looseSubtitles }
      }
    }),
    defineOperation('models:free-quota', { handle: () => deps.freeQuota.status() }),
    defineOperation('models:list', {
      input: z.object({ force: z.boolean().optional() }),
      handle: async ({ force }): Promise<ModelList> => {
        const snap = await deps.models.get({ force })
        return {
          models: snap.models.map((m) => ({ ...m, episodeCost: episodeCost(m) })),
          recommended: recommendedIds(snap.models.map((m) => m.id)),
          fetchedAt: new Date(snap.fetchedAt).toISOString(),
          offline: snap.offline
        }
      }
    }),
    defineOperation('dialog:open-files', {
      input: z.object({
        kind: z.enum(['media', 'subtitle', 'any']),
        multiple: z.boolean().optional()
      }),
      handle: async ({ kind, multiple }, ctx) => {
        const picked = await ctx.files.openFiles({
          multiple,
          filters: filters(kind, await deps.language())
        })
        const paths: string[] = []
        for (const p of picked) {
          const isSub = SUBTITLE_EXTENSIONS.some((e) => p.toLowerCase().endsWith(e))
          const ok = await validateInputFile(
            p,
            EXTENSIONS[kind],
            isSub ? MAX_SUBTITLE_BYTES : undefined
          ).catch(() => null)
          if (ok) paths.push(ok.path)
        }
        return { paths }
      }
    })
  ]
}
