import { Redactor } from './redact'

/**
 * Every secret the app holds is registered here (vault values) and masked in every transport.
 * Kept apart from `logger.ts` (which needs `electron`) so transport-free code can register
 * secrets without loading the Electron logger.
 */
export const redactor = new Redactor()
