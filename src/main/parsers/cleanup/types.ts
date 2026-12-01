import type { Node, SubtitleDocument } from '../core/types'

export interface CleanupOptions {
  /** Trechos para surdos: delimitados, rótulos de quem fala e, sem `keepLyrics`, letras. */
  readonly hearingImpaired: boolean
  /** Só tem efeito junto de `hearingImpaired`. */
  readonly keepLyrics: boolean
  readonly removeTags: boolean
  readonly removeEmoji: boolean
}

export interface CleanupReport {
  /** Falas que saíram do documento. */
  readonly removedCues: number
  /** Falas que ficaram, com o texto alterado. */
  readonly changedCues: number
}

export interface CleanupResult<F> {
  readonly doc: SubtitleDocument<F>
  readonly report: CleanupReport
}

/** O que as regras descobriram sobre uma fala enquanto a limpavam. */
export interface CueFindings {
  /** Rótulos de quem fala tirados de linhas que continuam na fala. */
  readonly speakers: string[]
  /** Há mais alguém na cue além de quem foi rotulado: o rótulo não vale para ela toda. */
  severalPeople: boolean
}

/**
 * Uma limpeza sobre os nós de uma fala. Pode descartar ou trocar nós de texto e tags, mas nunca
 * remove quebras de linha: quem apara as linhas alteradas é o motor.
 */
export interface CleanupRule {
  /**
   * `true` quando a regra tira conteúdo (emoji, trechos para surdos): a fala que sobrar sem letra
   * nem dígito sai. Remover só formatação não apaga fala com texto visível.
   */
  readonly removesContent: boolean
  /** Texto que segura a fala mesmo sem letra nem dígito (as notas, com letras mantidas). */
  readonly spares?: (text: string) => boolean
  /** Sem nada a remover, devolve a própria lista (o motor detecta mudança por referência). */
  apply(nodes: readonly Node[], findings: CueFindings): readonly Node[]
}

/** O que a limpeza precisa saber de um formato. */
export interface CleanupDialect {
  readonly tagRule: CleanupRule
  /** Reinterpreta o texto depois de uma passada: o que sobrou pode formar tags ou timings. */
  normalize(nodes: readonly Node[]): readonly Node[]
}
