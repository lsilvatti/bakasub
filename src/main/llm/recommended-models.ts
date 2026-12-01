/**
 * Modelos recomendados para legendas, na ordem em que aparecem. Curada à mão, num só arquivo.
 *
 * Base: ranking do ai-subtitle-translator (rodada de 15/09/2026). Ele traduz para húngaro (sem
 * gênero gramatical), em lotes de 100 falas e sem contexto: não mede concordância de gênero e
 * não serve para o custo (o custo vem do estimador do app, ver `preflight/episode-cost.ts`).
 * Validação própria de inglês para português (#158, 01/12/2026, Peaky Blinders S01E01): os três
 * ficaram sem defeito e acertaram 20/20 falas de concordância de gênero. `inception/mercury-2.5` e
 * `meta/muse-spark-1.3-contributor` saíram: o primeiro não existe no OpenRouter e o segundo não
 * chega ao catálogo recebido com a chave.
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
  'deepseek/deepseek-v4-flash',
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
