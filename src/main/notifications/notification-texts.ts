import type { JobStatus } from '../../shared/ipc-contract'
import type { UiLanguage } from '../services/ui-language'

/** UI languages; resolution (`ui.language` → OS locale) lives in `services/ui-language.ts`. */
export type NotificationLanguage = UiLanguage

export type JobNotifyStatus = Extract<
  JobStatus,
  'completed' | 'completed-with-warnings' | 'failed' | 'awaiting-confirmation'
>

export interface BatchSummary {
  name: string
  total: number
  /** `completed` + `completed-with-warnings`. */
  ok: number
  /** `failed` + `interrupted`. */
  failed: number
}

interface Texts {
  job: Record<JobNotifyStatus, string>
  /** Fallback label for an unnamed batch (loose files). */
  unnamedBatch: (total: number) => string
  batchDone: string
  batchFailed: string
  batchBody: (s: BatchSummary) => string
  batchConfirm: string
  batchConfirmBody: (name: string, count: number) => string
  updateTitle: string
  updateBody: (version: string) => string
}

/** Counts with the separators of the app language, not the system's. */
const count = (n: number, lang: NotificationLanguage): string =>
  new Intl.NumberFormat(lang).format(n)

const TEXT: Record<NotificationLanguage, Texts> = {
  en: {
    job: {
      completed: 'Job done',
      'completed-with-warnings': 'Done, with warnings',
      failed: 'Job failed',
      'awaiting-confirmation': 'Confirm the cost to translate'
    },
    unnamedBatch: (n) => `${count(n, 'en')} ${n === 1 ? 'file' : 'files'}`,
    batchDone: 'Batch done',
    batchFailed: 'Batch done, with failures',
    batchBody: (s) =>
      `${s.name}: ${count(s.ok, 'en')} of ${count(s.total, 'en')} done` +
      (s.failed ? `, ${count(s.failed, 'en')} failed` : ''),
    batchConfirm: 'Confirm the batch cost',
    batchConfirmBody: (name, n) =>
      `${name}: ${count(n, 'en')} ${n === 1 ? 'file waits' : 'files wait'} for confirmation`,
    updateTitle: 'Update available',
    updateBody: (v) => `BakaSub ${v} is available. Open Settings → About to update.`
  },
  'pt-BR': {
    job: {
      completed: 'Tarefa concluída',
      'completed-with-warnings': 'Tarefa concluída, com avisos',
      failed: 'A tarefa falhou',
      'awaiting-confirmation': 'Confirme o custo para traduzir'
    },
    unnamedBatch: (n) => `${count(n, 'pt-BR')} ${n === 1 ? 'arquivo' : 'arquivos'}`,
    batchDone: 'Lote concluído',
    batchFailed: 'Lote finalizado com falhas',
    batchBody: (s) =>
      `${s.name}: ${count(s.ok, 'pt-BR')} de ${count(s.total, 'pt-BR')} ${s.total === 1 ? 'concluído' : 'concluídos'}` +
      (s.failed ? `, ${count(s.failed, 'pt-BR')} com falha` : ''),
    batchConfirm: 'Confirme o custo do lote',
    batchConfirmBody: (name, n) =>
      `${name}: ${count(n, 'pt-BR')} ${n === 1 ? 'arquivo aguarda' : 'arquivos aguardam'} confirmação`,
    updateTitle: 'Atualização disponível',
    updateBody: (v) => `O BakaSub ${v} está disponível. Abra Configurações → Sobre para atualizar.`
  }
}

export const notificationText = (lang: NotificationLanguage): Texts => TEXT[lang]
