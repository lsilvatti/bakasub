import { z } from 'zod'
import {
  DEFAULT_INTEGRATION_CONFIG,
  integrationConfigSchema
} from '../integrations/integration-schema'
import { cleanupSchema } from '../jobs/cleanup-schema'

/**
 * Registro único das configurações comuns: chave -> schema + default. Ler uma chave ausente ou
 * com valor inválido devolve o default. Segredos NÃO entram aqui (ver `SecretVault`).
 */
export const SETTINGS_SCHEMA = {
  /** Catálogo de `/api/v1/models` com TTL (ver `src/main/llm/model-catalog.ts`). */
  'models.cache': {
    schema: z
      .object({
        /** `MODELS_CACHE_VERSION`; ausente = cache anterior ao campo (versão 1). */
        version: z.number().int().optional(),
        fetchedAt: z.number(),
        /** Itens já normalizados; o `ModelCatalog` revalida cada um ao ler. */
        models: z.array(z.unknown())
      })
      .nullable(),
    default: null
  },
  /** Modelo OpenRouter usado quando o preset não define um. */
  'translation.defaultModel': { schema: z.string().min(1).max(200).nullable(), default: null },
  /** Sem padrão de fábrica: o onboarding obriga o usuário a escolher. Sempre está em `targetLangs`. */
  'translation.defaultTargetLang': {
    schema: z.string().min(1).max(35).nullable(),
    default: null as string | null
  },
  /** Idiomas de destino habilitados pelo usuário (tela Languages). BCP-47 canônico. */
  'translation.targetLangs': {
    schema: z.array(z.string().min(1).max(35)).max(30),
    default: [] as string[]
  },
  /** Modelos favoritos (ids do OpenRouter): os únicos oferecidos ao traduzir. Contém o padrão. */
  'models.favorites': {
    schema: z.array(z.string().min(1).max(200)).max(50),
    default: [] as string[]
  },
  /** Preset usado quando o job não escolhe um. */
  'translation.defaultPresetId': { schema: z.string().min(1).max(64), default: 'builtin:series' },
  /** Idioma da interface e dos guias. `null` = seguir o idioma do sistema. */
  'ui.language': {
    schema: z.enum(['en', 'pt-BR']).nullable(),
    default: null as 'en' | 'pt-BR' | null
  },
  /** Último modo de saída escolhido ao traduzir um vídeo (`mux` = MKV, `subtitle` = só legenda). */
  'output.mode': {
    schema: z.enum(['mux', 'subtitle', 'both']),
    default: 'mux' as 'mux' | 'subtitle' | 'both'
  },
  /** Última nomeação escolhida ao extrair legendas (`player` = `<base>.<lang>.<ext>`). */
  'output.extractNaming': {
    schema: z.enum(['player', 'track']),
    default: 'player' as 'player' | 'track'
  },
  /** Última limpeza escolhida ao traduzir. `keepLyrics` só vale com `hearingImpaired`. */
  'translation.cleanup': {
    schema: cleanupSchema,
    default: { hearingImpaired: false, keepLyrics: true, removeTags: false, removeEmoji: false }
  },
  /** `debug` = log detalhado (tela Settings: "Verbose logging"). Vale na hora. */
  'logs.level': { schema: z.enum(['info', 'debug']), default: 'info' as 'info' | 'debug' },
  /** Checagem silenciosa de atualização após o boot (nunca baixa nem instala sozinha). */
  'updates.autoCheck': { schema: z.boolean(), default: true },
  /** Notificações nativas (ver `src/main/notifications`). Categoria só vale com o geral ligado. */
  'notifications.enabled': { schema: z.boolean(), default: true },
  'notifications.job': { schema: z.boolean(), default: true },
  'notifications.batch': { schema: z.boolean(), default: true },
  'notifications.update': { schema: z.boolean(), default: true },
  /** O convite para pôr a chave do TMDB (depois da primeira tradução) foi dispensado. */
  'tmdb.inviteDismissed': { schema: z.boolean(), default: false },
  /** Arte de uma obra da fila no fundo das telas sem arte própria (só renderer). */
  'ui.historyBackdrop': { schema: z.boolean(), default: true },
  /** Jobs executados ao mesmo tempo. */
  'jobs.concurrency': { schema: z.number().int().min(1).max(4), default: 2 },
  /**
   * Preflight: o job segue sozinho se o custo máximo estimado (USD) ficar abaixo disto. `0` (padrão)
   * = só quando o custo é zero. Sem opção "sempre perguntar": `null` apaga a linha (ver
   * `SettingsRepository.set`) e voltaria ao padrão, e `0` já pergunta para qualquer custo. Quem
   * nunca gravou o valor recebe o padrão; quem gravou um valor positivo mantém o seu.
   */
  'preflight.autoConfirmBelowUsd': { schema: z.number().min(0).max(1000), default: 0 },
  /**
   * Avançado: limites e retry das chamadas ao OpenRouter (ver docs/rate-limits.md). Lidos a cada
   * requisição, então valem para jobs em andamento. `freeRpm` 20 = limite do OpenRouter.
   */
  'llm.rateLimit.freeRpm': { schema: z.number().int().min(1).max(60), default: 20 },
  /** `null` = sem teto (o OpenRouter não limita modelos pagos; o provedor pode devolver 429). */
  'llm.rateLimit.paidRpm': {
    schema: z.number().int().min(1).max(1000).nullable(),
    default: null as number | null
  },
  /** Patamar da cota diária free: `auto` lê `GET /key`; `under-10` = 50/dia, `over-10` = 1000/dia. */
  'llm.rateLimit.freeTier': {
    schema: z.enum(['auto', 'under-10', 'over-10']),
    default: 'auto' as 'auto' | 'under-10' | 'over-10'
  },
  'llm.retry.maxThrottled': { schema: z.number().int().min(1).max(10), default: 5 },
  'llm.retry.maxTransient': { schema: z.number().int().min(1).max(10), default: 3 },
  'llm.retry.baseDelayMs': { schema: z.number().int().min(250).max(10_000), default: 1000 },
  'llm.retry.maxDelayMs': { schema: z.number().int().min(1000).max(120_000), default: 30_000 },
  /** Rodadas extras de um chunk (60 s, 120 s…) depois de esgotar o retry de transporte. */
  'llm.retry.chunkRounds': { schema: z.number().int().min(0).max(5), default: 2 },
  /**
   * Paralelismo da tradução (ver docs/llm.md, "Lanes"). `perJob` = máximo de lanes por arquivo
   * (1 = sequencial); `*MaxInFlight` = teto global de requisições em voo por faixa, somando
   * todos os jobs (o AIMD trabalha abaixo dele). Faixas recomendadas em `CONCURRENCY_RECOMMENDED`.
   */
  'llm.concurrency.perJob': { schema: z.number().int().min(1).max(8), default: 4 },
  'llm.concurrency.paidMaxInFlight': { schema: z.number().int().min(1).max(32), default: 8 },
  'llm.concurrency.freeMaxInFlight': { schema: z.number().int().min(1).max(10), default: 3 },
  /** Idiomas de origem preferidos (ordem) na seleção automática de faixas do batch. */
  'tracks.preferredSourceLangs': {
    schema: z.array(z.string().min(1).max(35)).max(10),
    default: ['en']
  },
  /** Configurações das integrações externas (API keys ficam no `SecretVault`). */
  'integrations.jellyfin': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.bazarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.sonarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.radarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  }
} as const satisfies Record<string, { schema: z.ZodType; default: unknown }>

export type SettingKey = keyof typeof SETTINGS_SCHEMA
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS_SCHEMA)[K]['schema']>
