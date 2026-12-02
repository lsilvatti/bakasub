import { RotateCcw, TriangleAlert } from 'lucide-react'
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

/** Rate limits and retries (see the "Limits, waits and retries" guide). Not in the wizard. */
export function AdvancedSection(): React.JSX.Element {
  const { t } = useTranslation()
  const quota = useFreeQuota().data
  const reset = useResetSettings()
  const [level, setLevel] = useSetting('logs.level')
  const [concurrency, setConcurrency] = useSetting('jobs.concurrency')
  const [tier, setTier] = useSetting('llm.rateLimit.freeTier')
  const [freeRpm, setFreeRpm] = useSetting('llm.rateLimit.freeRpm')
  const [paidRpm, setPaidRpm] = useSetting('llm.rateLimit.paidRpm')
  const [maxThrottled, setMaxThrottled] = useSetting('llm.retry.maxThrottled')
  const [maxTransient, setMaxTransient] = useSetting('llm.retry.maxTransient')
  const [baseDelay, setBaseDelay] = useSetting('llm.retry.baseDelayMs')
  const [maxDelay, setMaxDelay] = useSetting('llm.retry.maxDelayMs')
  const [rounds, setRounds] = useSetting('llm.retry.chunkRounds')
  const sec = (ms: number | undefined): number | undefined =>
    ms === undefined ? undefined : ms / 1000
  const ms = (s: number | null): number => Math.round((s ?? 0) * 1000)

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <p className="max-w-[65ch] flex-1 text-sm text-muted-foreground">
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

      <p role="status" className="border-y py-2 text-sm">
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

      <section aria-labelledby="jobs-title" className="grid gap-1">
        <h3 id="jobs-title" className="text-sm font-semibold">
          {t('settings.advanced.jobs')}
        </h3>
        <NumberSetting
          label={t('settings.advanced.concurrency')}
          help={t('help.concurrency')}
          value={concurrency}
          min={1}
          max={4}
          onSave={(v) => v !== null && setConcurrency(v)}
        />
      </section>

      <ParallelSettings />

      <div className="divide-y">
        <SettingRow
          label={t('settings.advanced.freeTier')}
          description={t('settings.advanced.freeTierHint')}
        >
          <Select value={tier ?? 'auto'} onValueChange={(v) => setTier(v as FreeTierSetting)}>
            <SelectTrigger className="w-56" aria-label={t('settings.advanced.freeTier')}>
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
          label={t('settings.advanced.freeRpm')}
          description={t('settings.advanced.freeRpmHint')}
          value={freeRpm}
          min={1}
          max={60}
          onSave={(v) => v !== null && setFreeRpm(v)}
        />
        <NumberSetting
          label={t('settings.advanced.paidRpm')}
          description={t('settings.advanced.paidRpmHint')}
          value={paidRpm}
          min={1}
          max={1000}
          nullable
          emptyLabel={t('settings.advanced.noLimit')}
          onSave={setPaidRpm}
        />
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

      <div className="divide-y border-t">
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
      </div>

      <section aria-labelledby="tools-title" className="grid gap-3 border-t pt-4">
        <h3 id="tools-title" className="text-sm font-semibold">
          {t('settings.advanced.tools')}
        </h3>
        <ToolsSection />
      </section>
    </div>
  )
}

/** Lanes per file and the global in-flight caps, each with its recommended band. */
function ParallelSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const [jobs] = useSetting('jobs.concurrency')
  const [perJob, setPerJob] = useSetting('llm.concurrency.perJob')
  const [paid, setPaid] = useSetting('llm.concurrency.paidMaxInFlight')
  const [free, setFree] = useSetting('llm.concurrency.freeMaxInFlight')
  const rec = (
    key: keyof typeof CONCURRENCY_RECOMMENDED,
    low: string,
    high: string
  ): Recommended => ({
    ...CONCURRENCY_RECOMMENDED[key],
    low,
    high
  })
  // Jobs rodando juntos × lanes de cada um: acima do teto, lanes ficam esperando vaga.
  const wanted = jobs !== undefined && perJob !== undefined ? jobs * perJob : null
  const starved = wanted !== null && paid !== undefined && jobs! > 1 && wanted > paid

  return (
    <section aria-labelledby="parallel-title" className="grid gap-1">
      <h3 id="parallel-title" className="text-sm font-semibold">
        {t('settings.advanced.parallel')}
      </h3>
      <p className="max-w-[65ch] text-xs text-muted-foreground">
        {t('settings.advanced.parallelBody')}
      </p>
      <div className="divide-y">
        <NumberSetting
          label={t('settings.advanced.perJob')}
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
        <NumberSetting
          label={t('settings.advanced.paidMaxInFlight')}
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
          label={t('settings.advanced.freeMaxInFlight')}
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
    </section>
  )
}
