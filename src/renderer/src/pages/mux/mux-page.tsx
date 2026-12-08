import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { unwrap } from '@renderer/lib/ipc'
import { isMp4 } from '@shared/file-types'
import { FileDrop } from '@renderer/components/files/file-drop'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { JobDetail } from '@renderer/components/jobs/job-detail'
import { Mp4Notice } from '@renderer/components/media/mp4-notice'
import { DropOriginalNote, NamePreview } from '@renderer/components/output/output-parts'
import { StickyActions } from '@renderer/components/common/sticky-actions'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useCreateJob } from '@renderer/data/jobs'
import { useProbe } from '@renderer/data/media'
import { errorMessage } from '@renderer/i18n/error-message'
import { languageName, TARGET_LANGUAGES } from '@renderer/lib/languages'
import { muxedName, outputFolder } from '@renderer/lib/output-names'
import { usePageState } from '@renderer/lib/page-state'
import {
  addRows,
  buildMuxRequest,
  MAX_MUX_SUBTITLES,
  muxReady,
  setDefaultRow,
  type MuxRow
} from './mux-rows'

/** Put existing subtitle files into a video, replacing it. Then follows the job. */
export function MuxPage({ onSwitchMode }: { onSwitchMode?: () => void } = {}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [source, setSource] = usePageState<string | null>('mux.source', null)
  const [rows, setRows] = usePageState<MuxRow[]>('mux.rows', [])
  const [setDefault, setSetDefault] = usePageState('mux.setDefault', true)
  const [keepOriginal, setKeepOriginal] = usePageState('mux.keepOriginal', true)
  const [jobId, setJobId] = usePageState<string | null>('mux.jobId', null)
  const create = useCreateJob()
  const probe = useProbe(source).data
  // Only an MP4 loses formatting when its subtitles are kept, and only if it has text ones.
  const mp4KeepsOriginals =
    keepOriginal && !!probe?.mp4 && probe.subtitles.some((tr) => tr.format !== null)
  // Languages the video already has: adding one again keeps both tracks.
  const present = new Set(probe?.subtitles.map((tr) => (tr.language ?? 'und').toLowerCase()))
  const name = (tag: string): string => languageName(tag, i18n.language)
  const update = (path: string, patch: Partial<MuxRow>): void =>
    setRows((rs) => rs.map((r) => (r.path === path ? { ...r, ...patch } : r)))

  const addFiles = (): void => {
    unwrap(window.api.dialog.openFiles('subtitle', true)).then(
      ({ paths }) => setRows((rs) => addRows(rs, paths)),
      (err: unknown) => toast.error(errorMessage(err))
    )
  }
  const start = (): void => {
    if (!source) return
    create.mutate(
      buildMuxRequest(source, rows, { setDefault, keepOriginalSubtitles: keepOriginal }),
      {
        onSuccess: (job) => setJobId(job.id),
        onError: (err) => toast.error(errorMessage(err))
      }
    )
  }

  if (jobId)
    return (
      <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-3 py-4 sm:px-6 sm:py-7">
        <h1 className="text-xl font-semibold tracking-tight">{t('pages.mux.title')}</h1>
        <section className="rounded-md border bg-card/92 p-3.5 sm:p-5">
          <JobDetail
            id={jobId}
            showQueueLink
            onAnother={() => {
              setJobId(null)
              setSource(null)
              setRows([])
            }}
          />
        </section>
      </div>
    )

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-3 py-4 sm:px-6 sm:py-7">
      <div className="grid gap-1">
        <h1 className="text-xl font-semibold tracking-tight">{t('pages.mux.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('muxPage.body')}</p>
      </div>
      <section className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-md border bg-card/92 p-3.5 sm:p-5">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-medium">{t('muxPage.video')}</h2>
          <FileDrop path={source} accept={['video']} onFile={setSource} />
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-medium">{t('muxPage.subtitles')}</h2>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('muxPage.empty')}</p>
          ) : null}
          <ul className="@container grid grid-cols-[minmax(0,1fr)] divide-y">
            {rows.map((r) => {
              const file = r.path.split(/[\\/]/).pop() ?? r.path
              return (
                <li
                  key={r.path}
                  className="grid grid-cols-[minmax(0,1fr)] gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <MiddleTruncate text={file} className="data flex-1 text-sm font-medium" />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('muxPage.remove', { name: file })}
                      onClick={() => setRows((rs) => rs.filter((x) => x.path !== r.path))}
                    >
                      <X />
                    </Button>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 @lg:grid-cols-[12rem_minmax(0,1fr)_auto]">
                    <Select
                      value={r.language}
                      onValueChange={(v) => update(r.path, { language: v, guessed: false })}
                    >
                      <SelectTrigger
                        aria-label={`${t('muxPage.language')}: ${file}`}
                        aria-invalid={!r.language || undefined}
                      >
                        <SelectValue placeholder={t('muxPage.needLanguage')} />
                      </SelectTrigger>
                      <SelectContent>
                        {[
                          ...new Set([...(r.language ? [r.language] : []), ...TARGET_LANGUAGES])
                        ].map((tag) => (
                          <SelectItem key={tag} value={tag}>
                            {name(tag)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      aria-label={`${t('muxPage.name')}: ${file}`}
                      value={r.name}
                      maxLength={200}
                      placeholder={r.language ? name(r.language) : t('muxPage.namePlaceholder')}
                      onChange={(e) => update(r.path, { name: e.target.value })}
                    />
                    <label className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={r.isDefault}
                        onCheckedChange={() => setRows((rs) => setDefaultRow(rs, r.path))}
                      />
                      {t('muxPage.isDefault')}
                    </label>
                  </div>
                  {r.guessed ? <p className="text-xs text-violet">{t('muxPage.guessed')}</p> : null}
                  {keepOriginal && r.language && present.has(r.language.toLowerCase()) ? (
                    <p className="text-xs text-muted-foreground">{t('muxPage.sameLanguage')}</p>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <Button
            className="justify-self-start"
            size="sm"
            disabled={rows.length >= MAX_MUX_SUBTITLES}
            onClick={addFiles}
          >
            <Plus />
            {t('muxPage.add')}
          </Button>
          {rows.length >= MAX_MUX_SUBTITLES ? (
            <p className="text-xs text-muted-foreground">{t('muxPage.max')}</p>
          ) : null}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="text-sm font-medium">{t('muxPage.options')}</h2>
          <label className="flex items-center gap-2.5 text-sm">
            <Checkbox checked={setDefault} onCheckedChange={(v) => setSetDefault(v === true)} />
            {t('muxPage.setDefault')}
          </label>
          <label className="flex items-center gap-2.5 text-sm">
            <Checkbox checked={keepOriginal} onCheckedChange={(v) => setKeepOriginal(v === true)} />
            {t('muxPage.keepOriginal')}
          </label>
          {!keepOriginal && source && !isMp4(source) ? <DropOriginalNote /> : null}
          <Mp4Notice keepsOriginals={mp4KeepsOriginals} />
        </div>

        {source ? <NamePreview names={[muxedName(source)]} folder={outputFolder(source)} /> : null}

        <StickyActions>
          {onSwitchMode ? (
            <Button variant="ghost" className="mr-auto" onClick={onSwitchMode}>
              {t('choose.toMany')}
            </Button>
          ) : null}
          <Button
            variant={source ? 'default' : 'outline'}
            disabled={!muxReady(source, rows) || create.isPending}
            onClick={start}
          >
            {t('muxPage.start')}
          </Button>
        </StickyActions>
      </section>
    </div>
  )
}
