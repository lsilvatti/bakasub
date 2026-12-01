const UPPERCASE = /[\p{Lu}\p{Lt}]/u
/** Minúsculas e letras sem caixa (CJK, árabe…). */
const NOT_UPPERCASE = /[\p{Ll}\p{Lm}\p{Lo}]/u

/** `true` quando há letras e todas são maiúsculas. */
export const isAllUppercase = (value: string): boolean =>
  UPPERCASE.test(value) && !NOT_UPPERCASE.test(value)
