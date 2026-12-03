import { useTranslation } from 'react-i18next'
import type { SidecarDownloadPlan } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'
import { FfmpegOption } from './ffmpeg-option'

/**
 * Tools, versions and servers of a download, and the folder they go to. `null` = closed.
 * `ffmpeg`: the plan lists ffmpeg as an opt-in; its row shows only while it is ticked.
 */
export function InstallConfirmDialog({
  plan,
  ffmpeg,
  onAccept,
  onOpenChange
}: {
  plan: SidecarDownloadPlan | null
  ffmpeg: { checked: boolean; onChange(checked: boolean): void } | null
  onAccept(): void
  onOpenChange(open: boolean): void
}): React.JSX.Element {
  const { t } = useTranslation()
  const rows = plan?.items
    .flatMap((item) => item.tools.map((tool) => ({ ...tool, host: item.host })))
    .filter((row) => row.name !== 'ffmpeg' || !ffmpeg || ffmpeg.checked)
  return (
    <Dialog open={plan !== null} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('welcome.tools.confirm.title')}
        description={t('welcome.tools.confirm.body')}
      >
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="pb-1 font-normal">{t('welcome.tools.confirm.tool')}</th>
              <th className="pb-1 font-normal">{t('welcome.tools.confirm.version')}</th>
              <th className="pb-1 font-normal">{t('welcome.tools.confirm.from')}</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((row) => (
              <tr key={row.name} className="border-t">
                <td className="py-1 font-medium">{row.name}</td>
                <td className="data py-1 tabular-nums">{row.version}</td>
                <td className="data py-1 break-all">{row.host}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {ffmpeg ? <FfmpegOption checked={ffmpeg.checked} onChange={ffmpeg.onChange} /> : null}
        <p className="grid gap-0.5 text-xs text-muted-foreground">
          {t('welcome.tools.confirm.folder')}
          <span className="data break-all text-foreground">{plan?.installDir}</span>
        </p>
        <DialogFooter>
          {/* Focused first, like the default button of the old system dialog. */}
          <DialogClose asChild>
            <Button variant="ghost" autoFocus>
              {t('actions.cancel')}
            </Button>
          </DialogClose>
          <Button onClick={onAccept}>{t('welcome.tools.confirm.accept')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
