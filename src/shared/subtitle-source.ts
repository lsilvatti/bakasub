import type { SubtitleTextFormat } from './ipc-contract'

/** Nomes que indicam faixa de placas/músicas (pouco ou nenhum diálogo). */
const SIGNS = /sign|song|karaoke|lyric/i

/** Nome que o mux dá à faixa que o app grava no MKV: `<Idioma> (BakaSub)`. */
const BAKASUB_TRACK_NAME = /\(BakaSub\)\s*$/i

/** O que a regra precisa de uma faixa embutida (`SubtitleTrack` do main e `SubtitleTrackInfo` do IPC). */
export interface EmbeddedTrackLike {
  readonly id: number
  readonly format: SubtitleTextFormat | null
  readonly language?: string
  readonly name?: string
  readonly forced: boolean
  readonly eventCount?: number
}

/** O que a regra precisa de uma legenda solta (`LooseSubtitleInfo`). */
export interface LooseSubtitleLike {
  readonly path: string
  readonly format: SubtitleTextFormat
  readonly language: string | null
  readonly forced: boolean
  readonly sdh: boolean
  /** Saída de uma execução anterior do BakaSub. */
  readonly bakasubOutput: boolean
}

/** Fonte escolhida: referência à faixa embutida ou à legenda solta, nunca os dados copiados. */
export type SubtitleSourcePick =
  | { readonly origin: 'embedded'; readonly id: number }
  | { readonly origin: 'loose'; readonly path: string }

interface Candidate {
  readonly pick: SubtitleSourcePick
  readonly language: string | undefined
  readonly format: SubtitleTextFormat
  readonly forced: boolean
  readonly signs: boolean
  readonly sdh: boolean
  readonly eventCount: number
  /** Saída anterior do BakaSub: nunca é escolhida sozinha. */
  readonly output: boolean
}

const primary = (tag: string | null | undefined): string | undefined =>
  tag ? tag.split('-')[0].split('_')[0].toLowerCase() : undefined

const embedded = (t: EmbeddedTrackLike & { format: SubtitleTextFormat }): Candidate => ({
  pick: { origin: 'embedded', id: t.id },
  language: primary(t.language),
  format: t.format,
  forced: t.forced,
  signs: !!t.name && SIGNS.test(t.name),
  sdh: false,
  eventCount: t.eventCount ?? 0,
  output: !!t.name && BAKASUB_TRACK_NAME.test(t.name)
})

const loose = (l: LooseSubtitleLike): Candidate => ({
  pick: { origin: 'loose', path: l.path },
  language: primary(l.language),
  format: l.format,
  forced: l.forced,
  signs: false,
  sdh: l.sdh,
  eventCount: 0,
  output: l.bakasubOutput
})

/** ASS/SSA carregam estilo e posicionamento; SRT e VTT empatam. */
const styled = (f: SubtitleTextFormat): number => (f === 'ass' || f === 'ssa' ? 0 : 1)

const identity = (c: Candidate): string | number =>
  c.pick.origin === 'embedded' ? c.pick.id : c.pick.path

/**
 * Ranqueamento único das fontes de uma tradução: faixas embutidas e legendas soltas ao lado do
 * vídeo. É a regra do arquivo único e do lote; `a` vem antes de `b` quando o resultado é negativo.
 *
 * Critérios, em ordem (o primeiro que diferencia decide):
 * 1. Idioma: posição na lista "Traduzir de" (`en-US` casa com `en`); idioma desconhecido ou fora
 *    da lista vem depois de todos os preferidos.
 * 2. Completa antes de forçada.
 * 3. ASS/SSA antes de SRT/VTT; diálogo antes de placas/músicas (nome com sign/song/karaoke/lyric).
 * 4. Desempate embutida × solta, quando idioma, tipo e formato empatam: **a faixa embutida vence**
 *    (decisão do usuário, 08/12/2026). É a fonte que o release trouxe e não depende de um arquivo
 *    que pode ter sido baixado à parte. A legenda solta segue na lista como alternativa.
 * 5. Resto, sempre determinístico: mais eventos (só entre faixas embutidas; a solta não informa a
 *    contagem), sem SDH, e por fim o menor id da faixa ou o caminho em ordem alfabética.
 *
 * Saídas anteriores do BakaSub (legenda solta `<base>.<destino>.<ext>` ou `.bakasub.`, faixa
 * embutida `<Idioma> (BakaSub)`) vão para o fim da lista, depois de qualquer outra fonte, e
 * `pickSubtitleSource` nunca as escolhe: elas não ganham de uma legenda no idioma de origem nem
 * como último recurso.
 */
function compare(prefs: readonly (string | undefined)[], a: Candidate, b: Candidate): number {
  const langRank = (c: Candidate): number => {
    const i = c.language === undefined ? -1 : prefs.indexOf(c.language)
    return i === -1 ? prefs.length : i
  }
  const key = (c: Candidate): number[] => [
    c.output ? 1 : 0,
    langRank(c),
    c.forced ? 1 : 0,
    styled(c.format),
    c.signs ? 1 : 0,
    c.pick.origin === 'embedded' ? 0 : 1,
    -c.eventCount,
    c.sdh ? 1 : 0
  ]
  const ka = key(a)
  const kb = key(b)
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
  const ia = identity(a)
  const ib = identity(b)
  return ia === ib ? 0 : ia < ib ? -1 : 1
}

function rank(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): Candidate[] {
  const prefs = preferredLangs.map(primary)
  const candidates: Candidate[] = [
    ...tracks.flatMap((t) => (t.format === null ? [] : [embedded({ ...t, format: t.format })])),
    ...looseSubtitles.map(loose)
  ]
  return candidates.sort((a, b) => compare(prefs, a, b))
}

/**
 * Fontes candidatas da melhor para a pior. Faixas sem formato de texto (VobSub/PGS) não entram.
 * A lista inclui as saídas anteriores do BakaSub, no fim, para a UI mostrá-las como alternativa.
 */
export function rankSubtitleSources(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick[] {
  return rank(tracks, looseSubtitles, preferredLangs).map((c) => c.pick)
}

/** A fonte que a seleção automática escolhe (ver `compare`), ou `null` quando não há nenhuma. */
export function pickSubtitleSource(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick | null {
  return rank(tracks, looseSubtitles, preferredLangs).find((c) => !c.output)?.pick ?? null
}
