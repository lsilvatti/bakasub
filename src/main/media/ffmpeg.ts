export interface Mp4Extraction {
  /** MP4 track ID (`properties.number` do `mkvmerge -J`). */
  readonly streamId: number
  readonly output: string
}

/**
 * Todas as faixas pedidas numa única leitura do MP4, convertidas para SRT (itálico e negrito
 * ficam). `-copyts` mantém a linha do tempo da origem, que é a do MKV gerado pelo `mkvmerge`;
 * sem ele o ffmpeg desconta o início do arquivo e a legenda sai fora de sincronia. `-f mov`
 * impede que o ffmpeg trate o arquivo como outro formato (listas que apontam para fora dele).
 */
export function buildSubtitleExtractArgs(
  source: string,
  tracks: readonly Mp4Extraction[]
): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-copyts',
    '-f',
    'mov',
    '-i',
    source,
    ...tracks.flatMap((t) => ['-map', `0:i:${t.streamId}`, '-c:s', 'srt', '-f', 'srt', t.output])
  ]
}

/**
 * Todo MP4 traz um estilo padrão na faixa (fonte e tamanho), que o ffmpeg repete em cada fala
 * como `<font face size>`: imporia essa fonte no player. Saem esses dois atributos; a tag que
 * fica vazia sai junto com o seu fechamento. Cor, itálico, negrito e sublinhado ficam.
 */
export function stripDefaultFont(srt: string): string {
  const kept: boolean[] = []
  return srt.replace(/<font\b[^>]*>|<\/font>/gi, (tag) => {
    if (tag.startsWith('</')) return (kept.pop() ?? true) ? tag : ''
    const rest = tag.replace(/\s+(?:face|size)="[^"]*"/gi, '')
    const keep = !/^<font\s*>$/i.test(rest)
    kept.push(keep)
    return keep ? rest : ''
  })
}
