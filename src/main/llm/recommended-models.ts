/**
 * Hand-curated recommended models for subtitles, in display order.
 *
 * Baseline: ai-subtitle-translator ranking (2026-09-15 run). It translates to Hungarian (no
 * grammatical gender) in 100-line batches without context, so it neither tests gender agreement
 * nor reflects real cost (cost comes from the app estimator, see `preflight/episode-cost.ts`).
 * Internal EN->PT-BR validation (#158, 2026-12-01, Peaky Blinders S01E01): all three passed
 * cleanly with 20/20 on gender agreement. `inception/mercury-2.5` and
 * `meta/muse-spark-1.3-contributor` were dropped (missing from OpenRouter / absent from the
 * authenticated catalog).
 * Second round (#175, 2026-12-02, Gurren Lagann S01E10, .ass without speaker names): DeepSeek
 * V4.1 Flash (pinned 1017 snapshot) replaced V4 Flash—20/20 vs 17/20 on gender, no shifted
 * lines, lower cost. Pinned snapshots are intentional: `~…-latest` aliases switch models without
 * notice and can bill at a different rate (Haiku latest billed 10x catalog price).
 *
 * Only IDs present in the current OpenRouter catalog are returned (`recommendedIds`).
 *
 * Intentionally excluded:
 * - free models: none finished a full movie in the benchmark;
 * - Tencent Hy-MT2: injects `<i>`/`<br>` tags absent from the source;
 * - Gemma 4: mixes other scripts into the output;
 * - Qwen 3.8 Flash, Tencent Hy3, MiniMax M3.1 Flash, Nemotron 3 Super, Solar Mini 4.5, and the
 *   V4 Flash latest alias: shift neighboring translations across blocks of lines (#175);
 * - Gemini 2.5 Flash Lite: fails Portuguese gender agreement (3.1 passes).
 */
export const RECOMMENDED_MODEL_IDS: readonly string[] = [
  // Cheapest.
  'deepseek/deepseek-v4.1-flash-1017',
  // Fast. Replaces Gemini 2.5 Flash Lite.
  'google/gemini-3.1-flash-lite',
  // Best readability.
  'openai/gpt-5.6-luna'
]

/** Recommended models present in the catalog, in curated order. Missing models are omitted. */
export function recommendedIds(catalogIds: Iterable<string>): string[] {
  const present = new Set(catalogIds)
  return RECOMMENDED_MODEL_IDS.filter((id) => present.has(id))
}
