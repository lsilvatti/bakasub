import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FileDrop } from '@renderer/components/files/file-drop'
import { OutputFolder } from '@renderer/components/files/output-folder'
import { JobDetail } from '@renderer/components/jobs/job-detail'
import { Mp4Notice } from '@renderer/components/media/mp4-notice'
import { TrackPicker } from '@renderer/components/media/track-picker'
import { ExtractNamingChoice } from '@renderer/components/output/extract-naming'
import { StickyActions } from '@renderer/components/common/sticky-actions'
import { Button } from '@renderer/components/ui/button'
import { useCreateJob } from '@renderer/data/jobs'
import { useProbe } from '@renderer/data/media'
import { useOutputPrefs } from '@renderer/data/output-prefs'
import { useNeedsFfmpeg } from '@renderer/data/sidecars'
import { errorMessage } from '@renderer/i18n/error-message'
import { extractedNames, outputFolder, repeatedLanguages } from '@renderer/lib/output-names'
import { cn } from '@renderer/lib/utils'
import type { ExtractNaming } from '@shared/ipc-contract'
import { usePageState } from '@renderer/lib/page-state'

/** Extract subtitle tracks from a video, no translation. Then follows the job. */
export function ExtractPage({
  onSwitchMode
}: { onSwitchMode?: () => void } = {}): React.JSX.Element {
  const { t } = useTranslation()
  const [source, setSource] = usePageState<string | null>('extract.source', null)
  const [tracks, setTracks] = usePageState<number[]>('extract.tracks', [])
  const [outputDir, setOutputDir] = usePageState<string | null>('extract.outputDir', null)
  const [jobId, setJobId] = usePageState<string | null>('extract.jobId', null)
  const [naming, setNaming] = usePageState<ExtractNaming | null>('extract.naming', null)
  const [overwrite, setOverwrite] = usePageState('extract.overwrite', false)
  const create = useCreateJob()
  const prefs = useOutputPrefs()
  const probe = useProbe(source).data
  const effectiveNaming = naming ?? prefs.naming
  const chosen = (probe?.subtitles ?? []).filter(
    (tr): tr is typeof tr & { format: NonNullable<typeof tr.format> } =>
      tr.format !== null && tracks.includes(tr.id)
  )
  const names = source ? extractedNames(source, chosen, effectiveNaming) : []
  const mp4Extracts = !!probe?.mp4 && probe.subtitles.some((tr) => tr.format !== null)
  const needsFfmpeg = useNeedsFfmpeg(mp4Extracts)
  const onTracks = useCallback((ids: number[]) => setTracks(ids), [setTracks])

  const start = (): void => {
    if (!source) return
    create.mutate(
      {
        kind: 'extract',
        source,
        trackIds: tracks,
        ...(outputDir ? { outputDir } : {}),
        options: { naming: effectiveNaming, ...(overwrite ? { overwrite: true } : {}) }
      },
      {
        onSuccess: (job) => {
          prefs.remember({ naming: effectiveNaming })
          setJobId(job.id)
        },
        onError: (err) => toast.error(errorMessage(err))
      }
    )
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-5 px-6 py-7">
      <div className="grid gap-1">
        <h1 className="text-xl font-semibold tracking-tight">{t('pages.extract.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('extractPage.body')}</p>
      </div>
      {jobId ? (
        <section className="rounded-md border bg-card/92 p-5">
          <JobDetail
            id={jobId}
            showQueueLink
            onAnother={() => {
              setJobId(null)
              setSource(null)
              setTracks([])
            }}
          />
        </section>
      ) : (
        <section className="grid gap-5 rounded-md border bg-card/92 p-5">
          <div className="grid gap-2">
            <h2 className="text-sm font-medium">{t('extractPage.video')}</h2>
            <FileDrop
              path={source}
              accept={['video']}
              onFile={(p) => {
                setSource(p)
                setTracks([])
              }}
            />
          </div>
          {source ? (
            <div className="grid gap-2">
              <h2 className="text-sm font-medium">{t('extractPage.tracks')}</h2>
              <TrackPicker
                key={source}
                path={source}
                mode="multi"
                value={tracks}
                onChange={onTracks}
              />
            </div>
          ) : null}
          <Mp4Notice extracts={mp4Extracts} />
          <div className="grid gap-2">
            <h2 className="text-sm font-medium">{t('extractPage.output')}</h2>
            <OutputFolder value={outputDir} onChange={setOutputDir} />
          </div>
          {source && tracks.length ? (
            <ExtractNamingChoice
              naming={effectiveNaming}
              onNaming={setNaming}
              overwrite={overwrite}
              onOverwrite={setOverwrite}
              names={names}
              folder={outputFolder(source, outputDir)}
              ambiguous={repeatedLanguages(chosen).length ? 1 : 0}
            />
          ) : null}
          <StickyActions>
            {onSwitchMode ? (
              <Button variant="ghost" className="mr-auto" onClick={onSwitchMode}>
                {t('choose.toMany')}
              </Button>
            ) : null}
            {source && tracks.length === 0 ? (
              <span className={cn('text-xs text-muted-foreground', !onSwitchMode && 'mr-auto')}>
                {t('extractPage.needTrack')}
              </span>
            ) : null}
            <Button
              variant={source ? 'default' : 'outline'}
              disabled={!source || tracks.length === 0 || needsFfmpeg || create.isPending}
              onClick={start}
            >
              {t('extractPage.start')}
            </Button>
          </StickyActions>
        </section>
      )}
    </div>
  )
}
