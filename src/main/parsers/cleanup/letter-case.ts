const UPPERCASE = /[\p{Lu}\p{Lt}]/u
/** Lowercase and caseless letters (CJK, Arabic, etc.). */
const NOT_UPPERCASE = /[\p{Ll}\p{Lm}\p{Lo}]/u

export const isAllUppercase = (value: string): boolean =>
  UPPERCASE.test(value) && !NOT_UPPERCASE.test(value)
