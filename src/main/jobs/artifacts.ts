import type { SubtitleTextFormat } from '../../shared/ipc-contract'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, stat, unlink } from 'node:fs/promises'
import type { SubtitleTrack } from '../media/mkv-probe'
import { outputNames } from '../media/naming'
import { replaceFile } from '../media/replace-file'
import type { JobStep } from '../../shared/ipc-contract'

export interface FileArtifact {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** Saídas de cada etapa, persistidas em `jobs.artifacts` (base do retry por etapa). */
export interface Artifacts {
  probe?: { tracks: SubtitleTrack[]; mp4?: true }
  extract?: {
    files: (FileArtifact & { trackId: number; format: SubtitleTextFormat; language?: string })[]
  }
  translate?: {
    file: FileArtifact & { format: SubtitleTextFormat }
    failedLines: import('../../shared/ipc-contract').FailedLine[]
    usage: NonNullable<import('../../shared/ipc-contract').JobResult['usage']>
    cache: NonNullable<import('../../shared/ipc-contract').JobResult['cache']>
    /** Passada de consistência de termos (ausente em jobs anteriores a ela). */
    consistency?: import('../../shared/ipc-contract').TermConsistencyReport
    /** Só jobs com limpeza. */
    cleanup?: import('../../shared/ipc-contract').SubtitleCleanupReport
  }
  preflight?: {
    estimate: import('../../shared/ipc-contract').PreflightEstimate
    /** `CoverageReport` completa (servida por `jobs:preflight`). */
    coverage: import('../parsers').CoverageReport
    /** System Prompt e blocos enviados (ausente em jobs anteriores a este campo). */
    prompt?: import('../../shared/ipc-contract').PromptSummary
    /** Falas de amostra da confirmação de custo (ausente em jobs anteriores a este campo). */
    sample?: import('../../shared/ipc-contract').PreflightSampleLine[]
    /**
     * Chaves de cache das falas que vão à IA, para o total do lote contar uma vez as repetidas
     * entre arquivos (`batch/batch-preflight.ts`). Só jobs de lote que usam o cache, fora de nova
     * tentativa de falas, e só enquanto aguardam confirmação: confirmar ou cancelar as apaga.
     */
    repeats?: RepeatKeys
  }
  /**
   * Preflight refeito a pedido da revisão (`jobs:set-memory`): a nova estimativa sempre para
   * para confirmação, mesmo abaixo de `preflight.autoConfirmBelowUsd`. Consumido pelo preflight.
   */
  reestimate?: true
  /**
   * Retry de um job cuja estimativa já tinha sido aceita: o preflight é refeito (a Job Memory
   * mudou), mas a nova estimativa não para de novo para confirmação, salvo cota free insuficiente.
   * Consumido pelo preflight.
   */
  preconfirmed?: true
  /**
   * Nova tentativa das falas que ficaram no original (`jobs:retry-lines`): a tradução de antes
   * (`base`, cópia no workdir) é o arquivo de partida; só `cueIds` vão ao LLM e as saídas de
   * antes são substituídas no lugar. `previous` devolve o job ao estado anterior num cancelamento.
   */
  patch?: {
    base: FileArtifact & { format: SubtitleTextFormat }
    cueIds: number[]
    previous: {
      status: 'completed-with-warnings'
      result: import('../../shared/ipc-contract').JobResult
      /** Artefatos de antes (`translate.file` = `base`): restaurados num cancelamento. */
      artifacts: Omit<Artifacts, 'patch'>
      /** Legenda publicada antes (substituída no lugar). */
      subtitle?: string
      /** MKV gerado antes (substituído no lugar). */
      mkv?: string
    }
  }
  /**
   * Nova tradução sem o cache de um job concluído (`jobs:retranslate`): as saídas dele, que este job
   * substitui no lugar (troca atômica no fim; cancelar ou falhar não as toca).
   */
  replace?: {
    /** Legenda publicada pelo job anterior. */
    subtitle?: string
    /** MKV gerado pelo job anterior. */
    mkv?: string
  }
  /**
   * Só em job arquivado (`jobs.archived_at`): o que `jobs/archive.ts` promove das etapas de retomada
   * apagadas, para o detalhe continuar mostrando.
   */
  archived?: { sourceLang?: string }
  validate?: { ok: true }
  write?: { outputs: string[] }
  mux?: { output: string; warnings: string[] }
}

export async function fileArtifact(path: string): Promise<FileArtifact> {
  const { size } = await stat(path)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return { path, size, sha256: hash.digest('hex') }
}

/** O arquivo ainda está lá e é o mesmo (tamanho + sha256). */
export async function verifyArtifact(a: FileArtifact): Promise<boolean> {
  try {
    const now = await fileArtifact(a.path)
    return now.size === a.size && now.sha256 === a.sha256
  } catch {
    return false
  }
}

/** Uma etapa está concluída quando seu artefato existe e os arquivos dele conferem. */
export async function isStepComplete(step: JobStep, a: Artifacts): Promise<boolean> {
  switch (step) {
    case 'probe':
      return a.probe !== undefined
    case 'extract':
      return a.extract !== undefined && (await allValid(a.extract.files))
    case 'translate':
      return a.translate !== undefined && (await verifyArtifact(a.translate.file))
    case 'preflight':
      return a.preflight !== undefined
    case 'validate':
      return a.validate !== undefined
    case 'write':
    case 'mux':
      // Saídas finais: nunca "reaproveitadas" num retry (o job só falha antes delas existirem).
      return false
  }
}

async function allValid(files: readonly FileArtifact[]): Promise<boolean> {
  for (const f of files) if (!(await verifyArtifact(f))) return false
  return true
}

/** Copia para `.partial` no mesmo diretório e renomeia: nunca deixa um arquivo final pela metade. */
export async function atomicCopy(src: string, finalPath: string): Promise<void> {
  const partial = outputNames.partial(finalPath)
  try {
    await copyFile(src, partial)
    await replaceFile(partial, finalPath)
  } catch (err) {
    await unlink(partial).catch(() => undefined)
    throw err
  }
}

/**
 * Chave de cache das falas de um job sem cache: `group` é a chave do Job Memory sem o context
 * hash (`cacheGroupKey`); `hashes[i]` (prefixo de 16 hex do context hash, colisão desprezível
 * dentro de um lote) tem `tokens[i]` tokens no texto de origem.
 */
export interface RepeatKeys {
  group: string
  hashes: string[]
  tokens: number[]
}
