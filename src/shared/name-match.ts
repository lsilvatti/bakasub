const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLocaleLowerCase('en')

/** `name` contains `query`, ignoring case, accents and surrounding spaces (volume browser filter). */
export const nameMatches = (name: string, query: string): boolean =>
  fold(name).includes(fold(query.trim()))
