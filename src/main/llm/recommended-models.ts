/**
 * Modelos recomendados para legendas, na ordem em que aparecem. Curada à mão, num só arquivo.
 *
 * Base: ranking do ai-subtitle-translator (rodada de 15/09/2026). Ele traduz para húngaro (sem
 * gênero gramatical), em lotes de 100 falas e sem contexto: não mede concordância de gênero e
 * não serve para o custo (o custo vem do estimador do app, ver `preflight/episode-cost.ts`).
 * A validação própria de inglês para português (#158) pode mudar esta lista.
 *
 * Só entram os ids presentes no catálogo do OpenRouter naquele momento (`recommendedIds`).
 *
 * Ficam de fora, de propósito:
 * - modelos grátis: nenhum terminou um filme no ranking;
 * - Tencent Hy-MT2: inserem tags `<i>`/`<br>` que o arquivo não tem;
 * - Gemma 4: mistura outros alfabetos no texto;
 * - DeepSeek v4.1: 13 vezes o custo, sem ganho;
 * - Gemini 2.5 Flash Lite: erra a concordância de gênero em português (o 3.1 acerta).
 */
export const RECOMMENDED_MODEL_IDS: readonly string[] = [
  // O mais barato.
  'inception/mercury-2.5',
  // Barato e confiável.
  'deepseek/deepseek-v4-flash',
  // Equilibrado.
  'meta/muse-spark-1.3-contributor',
  // Rápido. Entra no lugar do Gemini 2.5 Flash Lite.
  'google/gemini-3.1-flash-lite',
  // Melhor leitura.
  'openai/gpt-5.6-luna'
]

/** Recomendados presentes no catálogo, na ordem curada. Um modelo ausente some, sem erro. */
export function recommendedIds(catalogIds: Iterable<string>): string[] {
  const present = new Set(catalogIds)
  return RECOMMENDED_MODEL_IDS.filter((id) => present.has(id))
}
