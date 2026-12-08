import { RotateCcw, TriangleAlert } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  CONCURRENCY_RECOMMENDED,
  type FreeTierSetting,
  type PublicSettings
} from '@shared/ipc-contract'
import { GuideDialog } from '@renderer/components/common/guide-dialog'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useFreeQuota } from '@renderer/data/models'
import { useSetting } from '@renderer/data/preferences'
import { useResetSettings } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { cn } from '@renderer/lib/utils'
import { NumberSetting, SettingRow, type Recommended } from './setting-row'
import { ToolsSection } from './tools-section'

const ADVANCED_KEYS: (keyof PublicSettings)[] = [
  'jobs.concurrency',
  'logs.level',
  'llm.rateLimit.freeRpm',
  'llm.rateLimit.paidRpm',
  'llm.rateLimit.freeTier',
  'llm.retry.maxThrottled',
  'llm.retry.maxTransient',
  'llm.retry.baseDelayMs',
  'llm.retry.maxDelayMs',
  'llm.retry.chunkRounds',
  'llm.concurrency.perJob',
  'llm.concurrency.paidMaxInFlight',
  'llm.concurrency.freeMaxInFlight'
]
const TIERS: readonly FreeTierSetting[] = ['auto', 'under-10', 'over-10']

/** Faixa recomendada de uma setting de concorrência, com a consequência de cada lado. */
function useRecommended(): (
  key: keyof typeof CONCURRENCY_RECOMMENDED,
  low: string,
  high: string
) => Recommended {
  return (key, low, high) => ({ ...CONCURRENCY_RECOMMENDED[key], low, high })
}

/**
 * Rate limits and retries (see the "Limits, waits and retries" guide). Not in the wizard.
 * Settings shared by every model sit apart from the paid and free groups.
 */
export function AdvancedSection(): React.JSX.Element {
  const { t } = useTranslation()
  const reset = useResetSettings()
  const [level, setLevel] = useSetting('logs.level')

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start gap-3">
        <p className="min-w-[min(100%,16rem)] max-w-[65ch] flex-1 text-sm text-muted-foreground">
          {t('settings.advanced.body')}
        </p>
        <GuideDialog id="openrouter-limits" label={t('guides.openrouter-limits')} />
        <Button
          size="sm"
          disabled={reset.isPending}
          onClick={() =>
            reset.mutate(ADVANCED_KEYS, {
              onSuccess: () => toast.success(t('settings.advanced.restored')),
              onError: (err) => toast.error(errorMessage(err))
            })
          }
        >
          <RotateCcw />
          {t('settings.advanced.restore')}
        </Button>
      </div>

      <JobSettings />
      <RetrySettings />
      <PaidSettings />
      <FreeSettings />

      <Group title={t('settings.advanced.logs')}>
        <SettingRow
          label={t('settings.advanced.verbose')}
          description={t('settings.advanced.verboseHint')}
        >
          <Switch
            aria-label={t('settings.advanced.verbose')}
            checked={level === 'debug'}
            onCheckedChange={(on) => setLevel(on ? 'debug' : 'info')}
          />
        </SettingRow>
      </Group>

      <Group title={t('settings.advanced.tools')} className="gap-3">
        <ToolsSection />
      </Group>
    </div>
  )
}

/** Titled region; its rows are split by dividers, groups by spacing and a top rule. */
function Group({
  title,
  className,
  children
}: {
  title: string
  className?: string
  children: ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cn('grid gap-1 border-t pt-4', className)}>
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** Jobs at the same time and lanes per file: they apply to paid and free models alike. */
function JobSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const rec = useRecommended()
  const [concurrency, setConcurrency] = useSetting('jobs.concurrency')
  const [perJob, setPerJob] = useSetting('llm.concurrency.perJob')

  return (
    <Group title={t('settings.advanced.jobs')}>
      <div className="divide-y">
        <NumberSetting
          label={t('settings.advanced.concurrency')}
          help={t('help.concurrency')}
          value={concurrency}
          min={1}
          max={4}
          onSave={(v) => v !== null && setConcurrency(v)}
        />
        <NumberSetting
          label={t('settings.advanced.perJob')}
          description={t('settings.advanced.parallelBody')}
          value={perJob}
          min={1}
          max={8}
          recommended={rec(
            'llm.concurrency.perJob',
            t('settings.advanced.perJobLow'),
            t('settings.advanced.perJobHigh')
          )}
          onSave={(v) => v !== null && setPerJob(v)}
        />
      </div>
    </Group>
  )
}

/** Pace and in-flight cap for paid models, plus the warning when the jobs outgrow the cap. */
function PaidSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const rec = useRecommended()
  const [jobs] = useSetting('jobs.concurrency')
  const [perJob] = useSetting('llm.concurrency.perJob')
  const [paidRpm, setPaidRpm] = useSetting('llm.rateLimit.paidRpm')
  const [paid, setPaid] = useSetting('llm.concurrency.paidMaxInFlight')
  // Jobs rodando juntos × lanes de cada um: acima do teto, lanes ficam esperando vaga.
  const wanted = jobs !== undefined && perJob !== undefined ? jobs * perJob : null
  const starved = wanted !== null && paid !== undefined && jobs! > 1 && wanted > paid

  return (
    <Group title={t('settings.advanced.paid')}>
      <div className="divide-y">
        <NumberSetting
          label={t('settings.advanced.maxInFlight')}
          description={t('settings.advanced.paidMaxInFlightHint')}
          value={paid}
          min={1}
          max={32}
          recommended={rec(
            'llm.concurrency.paidMaxInFlight',
            t('settings.advanced.paidMaxInFlightLow'),
            t('settings.advanced.paidMaxInFlightHigh')
          )}
          onSave={(v) => v !== null && setPaid(v)}
        />
        <NumberSetting
          label={t('settings.advanced.rpm')}
          description={t('settings.advanced.paidRpmHint')}
          value={paidRpm}
          min={1}
          max={1000}
          nullable
          emptyLabel={t('settings.advanced.noLimit')}
          onSave={setPaidRpm}
        />
      </div>
      {starved ? (
        <p role="status" className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {t('settings.advanced.starved', {
            count: jobs,
            requestText: t('settings.advanced.requestCount', { count: perJob }),
            wanted,
            limit: paid
          })}
        </p>
      ) : null}
    </Group>
  )
}

/** Today's quota, the tier behind it, and the pace and cap for `:free` models. */
function FreeSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const rec = useRecommended()
  const quota = useFreeQuota().data
  const [tier, setTier] = useSetting('llm.rateLimit.freeTier')
  const [freeRpm, setFreeRpm] = useSetting('llm.rateLimit.freeRpm')
  const [free, setFree] = useSetting('llm.concurrency.freeMaxInFlight')

  return (
    <Group title={t('settings.advanced.free')}>
      <p role="status" className="text-sm">
        <span className="font-medium">{t('settings.advanced.quota')}: </span>
        {quota && quota.used !== null ? (
          t('settings.advanced.quotaValue', { used: quota.used, limit: quota.limit })
        ) : (
          <span className="text-muted-foreground">{t('settings.advanced.quotaUnknown')}</span>
        )}
        {quota ? (
          <span className="text-muted-foreground">
            {' · '}
            {t('settings.advanced.tierAuto', { tier: t(`settings.advanced.tier.${quota.tier}`) })}
          </span>
        ) : null}
      </p>
      <div className="divide-y">
        <SettingRow
          label={t('settings.advanced.freeTier')}
          description={t('settings.advanced.freeTierHint')}
        >
          <Select value={tier ?? 'auto'} onValueChange={(v) => setTier(v as FreeTierSetting)}>
            <SelectTrigger className="w-full sm:w-56" aria-label={t('settings.advanced.freeTier')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIERS.map((x) => (
                <SelectItem key={x} value={x}>
                  {t(`settings.advanced.tierOptions.${x}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <NumberSetting
          label={t('settings.advanced.maxInFlight')}
          description={t('settings.advanced.freeMaxInFlightHint')}
          value={free}
          min={1}
          max={10}
          recommended={rec(
            'llm.concurrency.freeMaxInFlight',
            t('settings.advanced.freeMaxInFlightLow'),
            t('settings.advanced.freeMaxInFlightHigh')
          )}
          onSave={(v) => v !== null && setFree(v)}
        />
        <NumberSetting
          label={t('settings.advanced.rpm')}
          description={t('settings.advanced.freeRpmHint')}
          value={freeRpm}
          min={1}
          max={60}
          onSave={(v) => v !== null && setFreeRpm(v)}
        />
      </div>
    </Group>
  )
}

/** Attempts and backoff: shared by paid and free models. */
function RetrySettings(): React.JSX.Element {
  const { t } = useTranslation()
  const [maxThrottled, setMaxThrottled] = useSetting('llm.retry.maxThrottled')
  const [maxTransient, setMaxTransient] = useSetting('llm.retry.maxTransient')
  const [baseDelay, setBaseDelay] = useSetting('llm.retry.baseDelayMs')
  const [maxDelay, setMaxDelay] = useSetting('llm.retry.maxDelayMs')
  const [rounds, setRounds] = useSetting('llm.retry.chunkRounds')
  const sec = (ms: number | undefined): number | undefined =>
    ms === undefined ? undefined : ms / 1000
  const ms = (s: number | null): number => Math.round((s ?? 0) * 1000)

  return (
    <Group title={t('settings.advanced.retries')}>
      <div className="divide-y">
        <NumberSetting
          label={t('settings.advanced.maxThrottled')}
          value={maxThrottled}
          min={1}
          max={10}
          onSave={(v) => v !== null && setMaxThrottled(v)}
        />
        <NumberSetting
          label={t('settings.advanced.maxTransient')}
          value={maxTransient}
          min={1}
          max={10}
          onSave={(v) => v !== null && setMaxTransient(v)}
        />
        <NumberSetting
          label={t('settings.advanced.baseDelay')}
          value={sec(baseDelay)}
          min={0.25}
          max={10}
          step={0.25}
          unit={t('settings.advanced.seconds')}
          onSave={(v) => setBaseDelay(ms(v))}
        />
        <NumberSetting
          label={t('settings.advanced.maxDelay')}
          value={sec(maxDelay)}
          min={1}
          max={120}
          step={0.5}
          unit={t('settings.advanced.seconds')}
          onSave={(v) => setMaxDelay(ms(v))}
        />
        <NumberSetting
          label={t('settings.advanced.chunkRounds')}
          description={t('settings.advanced.chunkRoundsHint')}
          value={rounds}
          min={0}
          max={5}
          onSave={(v) => v !== null && setRounds(v)}
        />
      </div>
    </Group>
  )
}
