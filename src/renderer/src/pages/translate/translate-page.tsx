import { useCallback } from 'react'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FileDrop } from '@renderer/components/files/file-drop'
import { JobDetail } from '@renderer/components/jobs/job-detail'
import { usePageBackdrop } from '@renderer/components/media/backdrop-context'
import type { JobCreateRequest, LooseSubtitleInfo } from '@shared/ipc-contract'
import type { MediaChoice } from '@renderer/components/media/media-choice'
import {
  ExternalSubtitle,
  type ExternalSubtitleValue
} from '@renderer/components/media/external-subtitle'
import { MediaPanel } from '@renderer/components/media/media-panel'
import { Mp4Notice } from '@renderer/components/media/mp4-notice'
import { TrackPicker } from '@renderer/components/media/track-picker'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'
import { useCreateJob, useJob, useStartPreview } from '@renderer/data/jobs'
import { useMediaLookup, useProbe } from '@renderer/data/media'
import { usePresets } from '@renderer/data/presets'
import { useOutputPrefs } from '@renderer/data/output-prefs'
import { useSettings } from '@renderer/data/settings'
import { useNeedsFfmpeg } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { existingTarget } from '@renderer/lib/existing-subtitle'
import { languageName } from '@renderer/lib/languages'
import { outputFolder, translateOutputNames } from '@renderer/lib/output-names'
import { usePageReducer, usePageState } from '@renderer/lib/page-state'
import { episodeCode } from '@renderer/lib/episode'
import { presetLabel } from '@renderer/lib/preset-labels'
import { translatableLoose } from '@renderer/lib/tracks'
import { suggestPreset } from '@renderer/lib/preset-suggestion'
import { stepDirection, withViewTransition } from '@renderer/lib/motion'
import { useStepFocus } from '@renderer/lib/use-step-focus'
import { CleanupLine } from '@renderer/components/output/cleanup-line'
import { cleanupSupport } from '@renderer/lib/cleanup'
import { OutputStep } from './output-step'
import { PresetStep } from './preset-step'
import { suggestionHint } from './suggestion-hint'
import { StepBar } from './step-bar'
import { WizardSummary } from './wizard-summary'
import {
  buildJobRequest,
  canContinue,
  canGo,
  initialWizard,
  stepsFor,
  looseSubtitleValue,
  soleSource,
  stepValid,
  wizardReducer,
  type WizardStep
} from './wizard-state'

/**
 * "Translate a file": file → track (video) → preset & context → output → job (preflight, progress).
 * `onSwitchMode`: from the first step, switch to the several-files (batch) mode.
 */
export function TranslatePage({
  onSwitchMode
}: { onSwitchMode?: () => void } = {}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [state, dispatch] = usePageReducer('translate.single', wizardReducer, initialWizard)
  const [jobId, setJobId] = usePageState<string | null>('translate.single.job', null)
  const [confirmExisting, setConfirmExisting] = usePageState('translate.single.confirm', false)
  const settings = useSettings().data
  const presets = usePresets().data ?? []
  const create = useCreateJob()
  const prefs = useOutputPrefs()
  const onTrack = useCallback(
    (ids: number[]) => ids[0] !== undefined && dispatch({ type: 'track', trackId: ids[0] }),
    [dispatch]
  )
  const onSubtitle = useCallback(
    (subtitle: ExternalSubtitleValue | null) => dispatch({ type: 'subtitle', subtitle }),
    [dispatch]
  )
  const onLoose = useCallback(
    (file: LooseSubtitleInfo) => dispatch({ type: 'subtitle', subtitle: looseSubtitleValue(file) }),
    [dispatch]
  )
  const onMedia = useCallback(
    (patch: Partial<MediaChoice>) => dispatch({ type: 'media', patch }),
    [dispatch]
  )

  const defaults = {
    model: settings?.['translation.defaultModel'] ?? null,
    targetLang: settings?.['translation.defaultTargetLang'] ?? null
  }
  const model = state.model ?? defaults.model
  const targetLang = state.targetLang ?? defaults.targetLang

  // Cached queries: the same keys the steps already use.
  const video = state.file?.kind === 'video' ? state.file.path : null
  const probeQuery = useProbe(video)
  const probe = probeQuery.data
  const track = probe?.subtitles.find((tr) => tr.id === state.trackId)
  const noUsableTrack = !!probe && !probe.subtitles.some((tr) => tr.format !== null)
  // Nothing to pick from: no text track and no subtitle file next to the video.
  const noSource = noUsableTrack && translatableLoose(probe?.looseSubtitles).length === 0
  const folderPath = state.subtitle?.origin === 'folder' ? state.subtitle.path : null
  const lookup = useMediaLookup(state.media.ref, null).data
  const work = lookup && state.media.ref && lookup.details.id === state.media.ref.id ? lookup : null
  // The details only reach the AI (and the backdrop) when included; the preset suggestion
  // (like the batch's) follows the work either way.
  const chosen = state.media.include ? (work ?? undefined) : undefined
  // What the person is translating, from the first step that lists sources.
  const workTitle = work?.details.title ?? state.media.libraryTitle ?? null
  const workEpisode =
    state.media.season !== null && state.media.episode !== null
      ? episodeCode(state.media.season, state.media.episode)
      : null
  const searchContext = {
    ...(workTitle ? { title: workTitle } : {}),
    season: state.media.season,
    episode: state.media.episode
  }
  const suggestion = work ? suggestPreset(work.details, presets) : null
  // `presetId: null` = follow the TMDB suggestion, else the default from Settings.
  const presetId =
    state.presetId ?? suggestion?.presetId ?? settings?.['translation.defaultPresetId'] ?? null
  const preset = presets.find((p) => p.id === presetId)
  const presetName = (id: string): string => {
    const p = presets.find((x) => x.id === id)
    return p ? presetLabel(p, t) : id
  }
  const created = useJob(jobId).data
  // Artwork: the chosen title while editing, the job's frozen media afterwards.
  const backdrop = jobId ? created?.media?.backdropUrl : chosen?.details.backdropUrl
  usePageBackdrop(backdrop)
  const existing = state.file
    ? existingTarget(targetLang, {
        path: state.file.path,
        kind: state.file.kind,
        tracks: probe?.subtitles
      })
    : null
  const targetName = targetLang ? languageName(targetLang, i18n.language) : ''

  const steps = stepsFor(state.file?.kind)
  const index = steps.indexOf(state.step)
  const last = index === steps.length - 1
  const stepTitle = useStepFocus<HTMLHeadingElement>(jobId ? 'job' : state.step)
  // One translatable source in total: nothing to decide, so Continue skips the track step.
  const sole =
    state.step === 'file' && probe && (!state.subtitle || state.subtitle.origin === 'folder')
      ? soleSource(probe.subtitles, probe.looseSubtitles)
      : null
  const autoTrackId = sole?.origin === 'embedded' ? sole.id : null
  const soleFile =
    sole?.origin === 'loose'
      ? translatableLoose(probe?.looseSubtitles).find((f) => f.path === sole.path)
      : undefined
  const autoSubtitle = soleFile ? looseSubtitleValue(soleFile) : null
  // The probe decides whether the track step opens: wait for it (a failed probe goes to the step).
  const probing = state.step === 'file' && probeQuery.isPending && video !== null
  const ready = canContinue(state, defaults) && !probing
  const reachable = (s: WizardStep): boolean => canGo(state, s, defaults)
  // Step changes slide in their direction (View Transition); the sidebar and status bar stay put.
  const go = (s: WizardStep): void =>
    withViewTransition(
      () => dispatch({ type: 'go', step: s, defaults }),
      [stepDirection(index, steps.indexOf(s))]
    )

  const isVideo = state.file?.kind === 'video'
  const outputMode = state.outputMode ?? prefs.mode
  const extOf = (path: string | undefined): string => path?.split('.').pop()?.toLowerCase() ?? 'srt'
  const subtitleExt = !isVideo
    ? extOf(state.file?.path)
    : state.subtitle
      ? extOf(state.subtitle.path)
      : (track?.format ?? 'srt')
  const outputNames =
    state.file && targetLang
      ? translateOutputNames(
          state.file.path,
          targetLang,
          subtitleExt,
          isVideo ? outputMode : 'subtitle'
        )
      : []
  const preview = state.file ? { names: outputNames, folder: outputFolder(state.file.path) } : null
  // An embedded track of an MP4 takes ffmpeg; the originals kept in the new MKV lose formatting.
  const mp4WithText = isVideo && !!probe?.mp4 && !noUsableTrack
  const mp4Extracts = mp4WithText && !state.subtitle
  const mp4KeepsOriginals =
    mp4WithText &&
    state.step === 'output' &&
    outputMode !== 'subtitle' &&
    state.mux.keepOriginalSubtitles
  const needsFfmpeg = useNeedsFfmpeg(mp4Extracts) && state.step !== 'file'
  const cleanup = state.cleanup ?? prefs.cleanup
  const cleanable = cleanupSupport([subtitleExt])

  const canClean = cleanable !== 'none'
  const request = (): JobCreateRequest =>
    buildJobRequest(state, suggestion?.presetId, prefs.mode, canClean ? cleanup : undefined)
  // On the last step, ask whether the job will stop at the cost review. When it will not, the button
  // names what happens, as the review would: nothing to the AI → "Create subtitle", else "Translate".
  const startPreview = useStartPreview(last && !needsFfmpeg ? previewRequest(request) : null)
  const startLabel =
    startPreview.needsReview !== false
      ? t('translate.start')
      : startPreview.toTranslate === 0
        ? t('preflight.generate')
        : t('translate.startNow')

  const createJob = (): void => {
    create.mutate(request(), {
      onSuccess: (job) => {
        // One call: two settings updates in a row would answer with stale snapshots.
        prefs.remember({
          ...(isVideo ? { mode: outputMode } : {}),
          ...(canClean ? { cleanup } : {})
        })
        setConfirmExisting(false)
        setJobId(job.id)
      },
      onError: (err) => toast.error(errorMessage(err))
    })
  }
  // Already has a subtitle in the target language: ask first (never silently).
  const start = (): void => (existing ? setConfirmExisting(true) : createJob())

  return (
    <div className="relative min-h-full">
      <div className="relative mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-3 py-4 sm:px-6 sm:py-7">
        <h1 className="text-xl font-semibold tracking-tight">{t('pages.translate.title')}</h1>

        {jobId ? (
          <section
            ref={stepTitle}
            tabIndex={-1}
            aria-label={created?.source}
            className="mx-auto w-full max-w-3xl rounded-md border bg-card/92 p-3.5 sm:p-5"
          >
            <JobDetail
              id={jobId}
              showQueueLink
              inspectPath={state.file?.kind === 'subtitle' ? state.file.path : undefined}
              onAdjust={(job) => {
                // The model and the cache choice may have changed on the cost review.
                const chosen = job.translation?.model
                dispatch({
                  type: 'set',
                  patch: {
                    memory: job.memory ?? 'use',
                    ...(chosen && chosen !== model ? { model: chosen } : {})
                  }
                })
                setJobId(null)
              }}
              onAnother={() => {
                setJobId(null)
                dispatch({ type: 'reset' })
              }}
              onRetranslated={(next) => setJobId(next.id)}
            />
          </section>
        ) : (
          <>
            <StepBar
              steps={steps}
              current={state.step}
              label={(s) => t(`translate.steps.${s}`)}
              done={(s) => steps.indexOf(s) <= state.furthest && stepValid(state, s, defaults)}
              reachable={reachable}
              onGo={go}
            />
            {state.notice === 'file-changed' ? (
              <p
                role="status"
                className="mx-auto flex items-center gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning"
              >
                <Info className="size-4 shrink-0" />
                {t('translate.fileChanged')}
              </p>
            ) : null}

            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
              <div className="vt-wizard-step grid grid-cols-[minmax(0,1fr)] min-w-0 gap-5">
                {state.step === 'preset' && state.file ? (
                  <MediaPanel fileName={state.file.name} value={state.media} onChange={onMedia} />
                ) : null}

                <section
                  className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-md border bg-card/92 p-3.5 sm:p-5"
                  aria-labelledby="translate-step"
                >
                  <h2
                    ref={stepTitle}
                    tabIndex={-1}
                    id="translate-step"
                    // The page title already says "Translate": on the first step this heading
                    // stays for screen readers and focus, not as a second visible title.
                    className={state.step === 'file' ? 'sr-only' : 'text-base font-semibold'}
                  >
                    {t(`translate.${state.step}.heading`)}
                  </h2>
                  {state.step === 'file' ? (
                    <>
                      <p className="text-sm text-muted-foreground">{t('translate.file.body')}</p>
                      <FileDrop
                        path={state.file?.path ?? null}
                        onFile={(path) => dispatch({ type: 'file', path })}
                      />
                    </>
                  ) : null}
                  {state.step === 'track' && state.file ? (
                    <>
                      {workTitle ? (
                        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                          <span className="font-medium">{workTitle}</span>
                          {workEpisode ? (
                            <span className="data text-muted-foreground">{workEpisode}</span>
                          ) : null}
                        </p>
                      ) : null}
                      {noSource ? null : (
                        <TrackPicker
                          path={state.file.path}
                          mode="single"
                          value={state.trackId === null ? [] : [state.trackId]}
                          onChange={onTrack}
                          loose={folderPath}
                          onLoose={onLoose}
                          autoSelect={state.subtitle === null}
                        />
                      )}
                      {probe ? (
                        <ExternalSubtitle
                          videoPath={state.file.path}
                          // A file from the folder is shown (and chosen) in the list above.
                          value={folderPath ? null : state.subtitle}
                          onChange={onSubtitle}
                          prominent={noSource}
                          mp4={probe.mp4}
                          searchContext={searchContext}
                        />
                      ) : null}
                    </>
                  ) : null}
                  {state.step === 'preset' ? (
                    <PresetStep
                      value={{ ...state, presetId }}
                      onChange={(patch) =>
                        dispatch({
                          type: 'set',
                          // Picking the suggestion again goes back to following it.
                          patch:
                            suggestion && patch.presetId === suggestion.presetId
                              ? { ...patch, presetId: null }
                              : patch
                        })
                      }
                      presetHint={suggestionHint({
                        t,
                        suggestion,
                        presetId,
                        hasWork: !!state.media.ref,
                        presetName,
                        onUseSuggestion: () => dispatch({ type: 'set', patch: { presetId: null } })
                      })}
                    />
                  ) : null}
                  {state.step === 'preset' ? (
                    <CleanupLine
                      value={cleanup}
                      support={cleanable}
                      onChange={(c) => dispatch({ type: 'set', patch: { cleanup: c } })}
                    />
                  ) : null}
                  {state.step === 'output' ? (
                    <OutputStep
                      video={isVideo}
                      inPlace={!probe?.mp4}
                      mode={outputMode}
                      mux={state.mux}
                      includeOriginal={state.subtitle ? state.includeOriginal : undefined}
                      onIncludeOriginal={(includeOriginal) =>
                        dispatch({ type: 'set', patch: { includeOriginal } })
                      }
                      preview={preview}
                      onMode={(m) => dispatch({ type: 'set', patch: { outputMode: m } })}
                      onMux={(patch) => dispatch({ type: 'mux', patch })}
                    />
                  ) : null}
                  {state.step === 'track' || state.step === 'output' || needsFfmpeg ? (
                    <Mp4Notice extracts={mp4Extracts} keepsOriginals={mp4KeepsOriginals} />
                  ) : null}

                  <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                    {index > 0 || onSwitchMode ? (
                      <Button
                        variant="ghost"
                        className="mr-auto"
                        onClick={() =>
                          index > 0
                            ? withViewTransition(() => dispatch({ type: 'back' }), ['step-back'])
                            : onSwitchMode?.()
                        }
                      >
                        {index > 0 ? t('translate.back') : t('choose.toMany')}
                      </Button>
                    ) : null}
                    {last ? (
                      <Button
                        variant="default"
                        disabled={needsFfmpeg || create.isPending}
                        onClick={start}
                      >
                        {create.isPending ? t('translate.starting') : startLabel}
                      </Button>
                    ) : (
                      <Button
                        // Without a file, "browse" in the drop area is the primary action.
                        variant={state.file ? 'default' : 'outline'}
                        disabled={!ready || needsFfmpeg}
                        onClick={() =>
                          withViewTransition(
                            () => dispatch({ type: 'next', defaults, autoTrackId, autoSubtitle }),
                            ['step-forward']
                          )
                        }
                      >
                        {t('translate.next')}
                      </Button>
                    )}
                  </div>
                </section>
              </div>

              <WizardSummary
                state={state}
                preset={preset}
                model={model}
                targetLang={targetLang}
                track={track}
                media={chosen}
                existing={existing}
                outputNames={outputNames}
                canGo={reachable}
                onGo={go}
              />
            </div>
          </>
        )}
      </div>

      <Dialog open={confirmExisting} onOpenChange={setConfirmExisting}>
        <DialogContent
          title={t('translate.existing.title', { language: targetName })}
          description={
            existing?.where === 'track'
              ? t('translate.existing.track', {
                  language: targetName,
                  name: existing.track.name ?? `#${existing.track.id}`
                })
              : t('translate.existing.file', { language: targetName })
          }
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button>{t('actions.cancel')}</Button>
            </DialogClose>
            <Button variant="default" disabled={create.isPending} onClick={createJob}>
              {t('translate.existing.go')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * The request to preview, or `null` when the answer only exists after the job starts: an embedded
 * video track is extracted inside the job, so its lines are unknown here.
 */
function previewRequest(build: () => JobCreateRequest): JobCreateRequest | null {
  try {
    const req = build()
    return req.kind === 'pipeline' && !req.subtitle ? null : req
  } catch {
    return null
  }
}
