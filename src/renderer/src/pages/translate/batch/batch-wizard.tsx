import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlanNotices } from '@renderer/components/files/source-picker'
import { Mp4Notice } from '@renderer/components/media/mp4-notice'
import { Button } from '@renderer/components/ui/button'
import { useBatchPlans, useCreateBatch, useIdentifyAll } from '@renderer/data/batches'
import { useMediaDetailsMany } from '@renderer/data/media'
import { usePresets } from '@renderer/data/presets'
import { qk } from '@renderer/data/query-keys'
import { suggestPreset } from '@renderer/lib/preset-suggestion'
import { useSettings } from '@renderer/data/settings'
import { useNeedsFfmpeg } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { unwrap } from '@renderer/lib/ipc'
import { usePageReducer, usePageState } from '@renderer/lib/page-state'
import { useStepFocus } from '@renderer/lib/use-step-focus'
import { isMp4 } from '@shared/file-types'
import { StepBar } from '../step-bar'
import { BatchBackdrop } from './batch-backdrop'
import { BatchRun } from './batch-detail'
import { useOutputPrefs } from '@renderer/data/output-prefs'
import { stepDirection, withViewTransition } from '@renderer/lib/motion'
import { BatchOutputStep } from './batch-output-step'
import type { BatchCtx } from './batch-ctx'
import { applyEdits, findLibrarySeed, seedRows } from './batch-rows'
import {
  batchCanGo,
  batchCleanupSupport,
  batchStepValid,
  batchSteps,
  batchWizardReducer,
  buildBatchRequest,
  groupingOf,
  initialBatchWizard,
  rowProblems,
  type BatchFlavor,
  type BatchStep
} from './batch-state'
import { BatchSummary } from './batch-summary'
import { FilesStep } from './files-step'
import { SettingsStep } from './settings-step'
import { TracksStep } from './tracks-step'
import { WorksStep } from './works-step'
import { rowsOf, singleWork, type PresetSuggestions } from './works'

const FLAVORS: readonly BatchFlavor[] = ['pipeline', 'translate']

/** New backdrop draw on each step change (called from event handlers only). */
const newDraw = (): number => Math.random()

/**
 * "Translate several files": files → tracks (videos) → titles (skipped for a single recognized
 * title) → preset & context → output, then the batch screen (total cost, progress). Same look as
 * the single-file wizard.
 */
export function BatchWizard({ onSwitchMode }: { onSwitchMode: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [state, dispatch] = usePageReducer(
    'translate.batch',
    batchWizardReducer,
    initialBatchWizard
  )
  const [batchId, setBatchId] = usePageState<string | null>('translate.batch.id', null)
  const settings = useSettings().data
  const defaults = {
    model: settings?.['translation.defaultModel'] ?? null,
    targetLang: settings?.['translation.defaultTargetLang'] ?? null
  }
  const create = useCreateBatch()

  const prefs = useOutputPrefs()
  const plans = useBatchPlans(state.source)
  const available = FLAVORS.filter((k) => (plans[k]?.items.length ?? 0) > 0)
  const flavor =
    state.flavor && available.includes(state.flavor) ? state.flavor : (available[0] ?? null)
  const plan = flavor ? plans[flavor] : undefined
  const unseededItems = useMemo(
    () => (plan ? plan.items.filter((it) => !findLibrarySeed(state.librarySeeds, it.path)) : []),
    [plan, state.librarySeeds]
  )
  const identify = useIdentifyAll(unseededItems)
  // Rows only once every unseeded file is identified: the automatic grouping depends on it.
  const ids = useMemo(() => {
    if (!plan || !identify.settled) return null
    const byPath = new Map(unseededItems.map((it, i) => [it.path, identify.data[i]]))
    return plan.items.map((it) => byPath.get(it.path))
  }, [plan, unseededItems, identify.settled, identify.data])
  const idsKey = ids?.map((x) => x?.match?.id ?? x?.release.title ?? '').join('|')
  const targetLangs = settings?.['translation.targetLangs']
  const langsKey = targetLangs?.join(',')
  const seeded = useMemo(
    () => (plan && ids ? seedRows(plan, ids, targetLangs ?? [], state.librarySeeds) : null),
    // `ids` is a new array every render; its content is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan, idsKey, langsKey, state.librarySeeds]
  )
  const rows = useMemo(
    () => (seeded ? applyEdits(seeded, state.edits) : null),
    [seeded, state.edits]
  )
  const grouping = groupingOf(state, rows ?? [], defaults.targetLang)
  const single = rows ? singleWork(grouping, rows) : null
  const problems = rows ? rowProblems(grouping, rows) : []
  const presets = usePresets().data ?? []
  const details = useMediaDetailsMany(grouping.works.map((w) => w.ref))
  const suggestions: PresetSuggestions = Object.fromEntries(
    grouping.works.map((w, i) => {
      const d = details[i]
      return [w.id, d && w.ref && d.id === w.ref.id ? suggestPreset(d, presets) : null]
    })
  )
  const tmdbKeyStatus = useQuery({
    queryKey: qk.settings.tmdbKey(),
    queryFn: () => unwrap(window.api.settings.tmdbKeyStatus()),
    enabled: Boolean(state.librarySeeds)
  })

  const ctx: BatchCtx | null =
    plan && flavor && rows
      ? {
          plan,
          flavor,
          rows,
          grouping,
          single,
          regrouped: state.grouping !== null,
          problems,
          noTmdbKey: state.librarySeeds
            ? tmdbKeyStatus.data?.present === false
            : !!ids?.some((x) => x?.status === 'no-key'),
          suggestions,
          options: state.options,
          edit: (edits) => dispatch({ type: 'edit', edits }),
          setGrouping: (g) => dispatch({ type: 'grouping', grouping: g }),
          setOptions: (patch) => dispatch({ type: 'options', patch })
        }
      : null

  // A single recognized title skips the Titles step, unless the user is already on it.
  const steps = batchSteps(flavor, !!single && state.step !== 'works')
  const step = steps.includes(state.step) ? state.step : 'files'
  const index = steps.indexOf(step)
  const last = index === steps.length - 1
  const stepTitle = useStepFocus<HTMLHeadingElement>(batchId ? 'job' : step)
  const valid = (s: BatchStep): boolean =>
    batchStepValid(s, { rows, grouping, options: state.options, defaults })
  const reachable = (s: BatchStep): boolean => batchCanGo({ ...state, step }, steps, s, valid)
  // Same step motion as the single-file wizard (View Transition in the direction of travel).
  const go = (s: BatchStep): void =>
    withViewTransition(
      () => dispatch({ type: 'go', step: s, index: steps.indexOf(s), draw: newDraw() }),
      [stepDirection(index, steps.indexOf(s))]
    )

  // Like the single-file wizard: artwork only once the works are known (from Works on), and
  // only of works whose media context goes to the AI.
  const backdropRefs =
    ctx && (step === 'works' || step === 'preset' || step === 'output')
      ? grouping.works.flatMap((w) =>
          w.ref &&
          w.includeMedia &&
          rowsOf(grouping, ctx.rows, w.id).some((i) => ctx.rows[i].include)
            ? [w.ref]
            : []
        )
      : []

  const start = (): void => {
    if (!ctx) return
    const request = buildBatchRequest(
      ctx.plan,
      ctx.rows,
      grouping,
      state.options,
      suggestions,
      prefs.mode,
      prefs.cleanup
    )
    const canClean = batchCleanupSupport(ctx.plan.kind, ctx.rows) !== 'none'
    create.mutate(request, {
      onSuccess: (b) => {
        prefs.remember({
          ...(ctx.flavor === 'pipeline' ? { mode: state.options.outputMode ?? prefs.mode } : {}),
          ...(canClean ? { cleanup: state.options.cleanup ?? prefs.cleanup } : {})
        })
        setBatchId(b.id)
      },
      onError: (err) => toast.error(errorMessage(err))
    })
  }
  const included = rows?.filter((r) => r.include).length ?? 0
  const mp4Extracts = flavor === 'pipeline' && !!rows?.some((r) => r.include && isMp4(r.item.path))
  const mp4KeepsOriginals =
    mp4Extracts &&
    step === 'output' &&
    (state.options.outputMode ?? prefs.mode) !== 'subtitle' &&
    state.options.mux.keepOriginalSubtitles
  const needsFfmpeg = useNeedsFfmpeg(mp4Extracts) && step !== 'files'

  return (
    <div className="relative min-h-full">
      {!batchId ? <BatchBackdrop refs={backdropRefs} draw={state.draw} /> : null}
      <div className="relative mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-3 py-4 sm:px-6 sm:py-7">
        <h1 className="text-xl font-semibold tracking-tight">{t('batch.title')}</h1>

        {batchId ? (
          <BatchRun
            id={batchId}
            sectionRef={stepTitle}
            onAnother={() => {
              setBatchId(null)
              dispatch({ type: 'reset' })
            }}
            onAdjust={(reviewed) => {
              // Like the single file: the wizard keeps its choices; only the cache choice may
              // have changed on the cost review.
              if (reviewed.length)
                dispatch({
                  type: 'options',
                  patch: { memory: reviewed.every((j) => j.memory === 'skip') ? 'skip' : 'use' }
                })
              setBatchId(null)
            }}
          />
        ) : (
          <>
            <StepBar
              steps={steps}
              current={step}
              label={(s) => t(`batch.steps.${s}`)}
              done={(s) => steps.indexOf(s) <= state.furthest && s !== step && valid(s)}
              reachable={reachable}
              onGo={go}
            />
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
              <section
                className="vt-wizard-step grid grid-cols-[minmax(0,1fr)] min-w-0 gap-4 rounded-md border bg-card/92 p-3.5 sm:p-5"
                aria-labelledby="batch-step"
              >
                <h2
                  ref={stepTitle}
                  tabIndex={-1}
                  id="batch-step"
                  className="text-base font-semibold"
                >
                  {step === 'preset' && single
                    ? t('translate.preset.heading')
                    : t(`batch.${step}.heading`)}
                </h2>
                {step === 'files' ? (
                  <FilesStep
                    source={state.source}
                    onSource={(source) => dispatch({ type: 'source', source })}
                    plans={plans}
                    flavor={flavor}
                    onFlavor={(f) => dispatch({ type: 'flavor', flavor: f })}
                    identifying={!!plan && !identify.settled}
                    ctx={ctx}
                  />
                ) : null}
                {step === 'tracks' && !ctx ? (
                  plans.error ? (
                    <p role="alert" className="text-sm text-destructive">
                      {errorMessage(plans.error)}
                    </p>
                  ) : plans.pending ? (
                    <p className="text-sm text-muted-foreground">{t('batch.files.reading')}</p>
                  ) : (
                    <>
                      {plans.pipeline ? <PlanNotices plan={plans.pipeline} /> : null}
                      <p className="text-sm text-warning">{t('batch.files.none')}</p>
                    </>
                  )
                ) : null}
                {ctx && step === 'tracks' ? <TracksStep ctx={ctx} /> : null}
                {ctx && step === 'works' ? <WorksStep ctx={ctx} /> : null}
                {ctx && step === 'preset' ? <SettingsStep ctx={ctx} onGo={go} /> : null}
                {ctx && step === 'output' ? <BatchOutputStep ctx={ctx} /> : null}

                {step === 'tracks' || step === 'output' || needsFfmpeg ? (
                  <Mp4Notice extracts={mp4Extracts} keepsOriginals={mp4KeepsOriginals} />
                ) : null}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                  <Button
                    variant="ghost"
                    className="mr-auto"
                    onClick={() => (index > 0 ? go(steps[index - 1]) : onSwitchMode())}
                  >
                    {index > 0 ? t('translate.back') : t('choose.toSingle')}
                  </Button>
                  {last ? (
                    <Button
                      variant="default"
                      disabled={create.isPending || needsFfmpeg || !steps.every(valid)}
                      onClick={start}
                    >
                      {create.isPending
                        ? t('batch.starting')
                        : t('batch.start', { count: included })}
                    </Button>
                  ) : (
                    <Button
                      variant={step === 'files' && !valid(step) ? 'outline' : 'default'}
                      disabled={!valid(step) || needsFfmpeg}
                      onClick={() => go(steps[index + 1])}
                    >
                      {t('translate.next')}
                    </Button>
                  )}
                </div>
              </section>
              <BatchSummary
                source={state.source}
                ctx={ctx}
                steps={steps}
                furthest={state.furthest}
                current={step}
                canGo={reachable}
                onGo={go}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
