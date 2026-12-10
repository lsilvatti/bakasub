import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'

/**
 * Asks before a permanent deletion from History. The text says it cannot be undone and that the
 * job leaves the statistics. Cancel has the focus, so Enter never deletes by accident.
 * `open` false = closed.
 */
export function DeleteConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  pending = false,
  onConfirm,
  onOpenChange
}: {
  open: boolean
  title: string
  /** What will be deleted. The "permanent, leaves the statistics" line is added here. */
  children: ReactNode
  confirmLabel: string
  pending?: boolean
  onConfirm: () => void
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title}>
        <div className="grid gap-2 text-sm">
          {children}
          <p className="text-muted-foreground">{t('history.confirm.permanent')}</p>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus>
              {t('actions.cancel')}
            </Button>
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
