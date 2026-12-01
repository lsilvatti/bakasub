import type { Node, SubtitleDocument } from '../core/types'

export interface CleanupOptions {
  /** Trechos para surdos. Ainda sem regra: ligar não altera o documento. */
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
  /** Sem nada a remover, devolve a própria lista (o motor detecta mudança por referência). */
  apply(nodes: readonly Node[]): readonly Node[]
}

/** O que a limpeza precisa saber de um formato. */
export interface CleanupDialect {
  readonly tagRule: CleanupRule
  /** Reinterpreta o texto depois de uma passada: o que sobrou pode formar tags ou timings. */
  normalize(nodes: readonly Node[]): readonly Node[]
}
